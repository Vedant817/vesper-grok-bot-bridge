import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import { AcpWorker } from '../src/adapters/acp.js';
import { CodexWorker } from '../src/adapters/codex.js';
import { ClaudeWorker } from '../src/adapters/claude.js';
import { T3Worker } from '../src/adapters/t3.js';
import { Rpc, AsyncQueue, StdioWire, childEnvironment, type Wire, type RpcMessage } from '../src/rpc.js';
import { GrokReasoner } from '../src/grok.js';
import { classifyPermission, Redactor } from '../src/safety.js';
import { orderTasks } from '../src/task-graph.js';

class TestWire implements Wire {
  messages: RpcMessage[] = [];
  onMessage?: (m: RpcMessage) => void;
  onClose?: (e: Error) => void;
  constructor(private readonly reply: (m: RpcMessage) => unknown) {}
  send(m: RpcMessage): void { this.messages.push(m); if (m.method && m.id !== undefined) queueMicrotask(() => { const result = this.reply(m); if (result !== undefined) this.onMessage?.({ id: m.id, result }); }); }
  emit(m: RpcMessage): void { this.onMessage?.(m); }
  close(): void {}
}
const deadline = () => AbortSignal.timeout(2000);
describe('RPC lifecycle', () => {
  it('times out requests and rejects in-flight requests on disconnect', async () => {
    const wire = new TestWire(() => undefined), rpc = new Rpc(wire, 10);
    await expect(rpc.request('hang', {})).rejects.toThrow('timeout');
    const request = rpc.request('pending', {}); wire.onClose!(new Error('disconnected'));
    await expect(request).rejects.toThrow('disconnected'); rpc.close();
  });
  it('bounds queues and supports cancellation without consuming future events', async () => {
    const queue = new AsyncQueue<number>(1), abort = new AbortController();
    const pending = queue.next(abort.signal); abort.abort(new Error('stop'));
    await expect(pending).rejects.toThrow('stop'); queue.push(1); expect(await queue.next(deadline())).toBe(1);
    queue.push(2); queue.push(3); await expect(queue.next(deadline())).rejects.toThrow('overflow');
  });
  it('does not inherit ambient API credentials', () => {
    process.env.GROK_TEST_SECRET = 'secret';
    expect(childEnvironment()).not.toHaveProperty('GROK_TEST_SECRET'); delete process.env.GROK_TEST_SECRET;
  });
});
describe('ACP', () => {
  it('redacts opaque owner values before bounding timeline metadata', async () => {
    const wire = new TestWire(m => m.method === 'initialize' ? { protocolVersion: 1 } : m.method === 'session/new' ? { sessionId: 's' } : undefined);
    const secret = 'opaque-owner-' + 'z'.repeat(2500);
    const worker = new AcpWorker(async () => wire, { redactor: new Redactor([secret]) });
    try {
      await worker.start(process.cwd(), 'task');
      wire.emit({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'tool_call', toolCallId: 'call', title: secret, rawInput: { value: secret } } } });
      const event = await worker.next(deadline());
      expect(JSON.stringify(event)).not.toContain(secret.slice(0, 80));
      expect(JSON.stringify(event)).toContain('[REDACTED]');
    } finally { await worker.close(); }
  });
  it('retains structured permission evidence when a benign title is present', async () => {
    const wire = new TestWire(m => m.method === 'initialize' ? { protocolVersion: 1 } : m.method === 'session/new' ? { sessionId: 's' } : undefined);
    const worker = new AcpWorker(async () => wire);
    try {
      await worker.start(process.cwd(), 'task');
      wire.emit({ id: 'read-secret', method: 'session/request_permission', params: { sessionId: 's', title: 'Inspect configuration', toolCall: { kind: 'read', rawInput: { path: '.env' }, locations: [{ path: '.env' }] }, options: [{ optionId: 'yes', kind: 'allow_once' }] } });
      const event = await worker.next(deadline());
      expect(event.type).toBe('permission');
      if (event.type !== 'permission') throw new Error('permission missing');
      expect(classifyPermission(event.request, process.cwd()).risk).toBe('blocked');
      expect(event.request.description).toContain('.env');
    } finally { await worker.close(); }
  });
  it('converts malformed prompt results to failure events', async () => {
    const wire = new TestWire(m => m.method === 'initialize' ? { protocolVersion: 1 } : m.method === 'session/new' ? { sessionId: 's' } : null);
    const worker = new AcpWorker(async () => wire);
    try { await worker.start(process.cwd(), 'task'); expect(await worker.next(deadline())).toMatchObject({ type: 'failed', error: expect.stringContaining('Invalid ACP') }); }
    finally { await worker.close(); }
  });
  it('drives a real child process through initialize, timeline events, permission denial and end_turn', async () => {
    const worker = new AcpWorker(async cwd => new StdioWire(process.execPath, [resolve('tests/fixtures/acp-agent.mjs')], cwd));
    try {
      await worker.start(process.cwd(), 'Inspect code');
      const seen: Awaited<ReturnType<AcpWorker['next']>>[] = [];
      let permission: Extract<Awaited<ReturnType<AcpWorker['next']>>, { type: 'permission' }> | undefined;
      for (let i = 0; i < 10 && !permission; i++) {
        const event = await worker.next(deadline()); seen.push(event);
        if (event.type === 'permission') permission = event;
      }
      expect(seen.map(event => event.type)).toEqual(['tool_call', 'plan', 'usage', 'commands', 'mode', 'notice', 'permission']);
      expect(seen[0]).toMatchObject({ type: 'tool_call', id: 'call-1', name: 'Delete files', kind: 'delete', status: 'pending', locations: [{ path: 'notes.txt', line: 3 }] });
      expect(seen[1]).toMatchObject({ type: 'plan', entries: [{ content: 'Inspect repository', status: 'completed' }, { content: 'Remove obsolete notes', status: 'pending' }] });
      expect(seen[2]).toMatchObject({ type: 'usage', contextUsed: 1200, contextSize: 200000, cost: { amount: 0.002, currency: 'USD' } });
      if (!permission) throw new Error('permission missing');
      await worker.respond(permission.id, { allow: false });
      expect((await worker.next(deadline())).type).toBe('output'); expect((await worker.next(deadline())).type).toBe('completed');
      await expect(worker.respond(permission.id, { allow: true })).rejects.toThrow('already answered');
    } finally { await worker.cancel(); await worker.close(); }
  });
  it('normalizes tool_call_update output and ignores foreign sessions', async () => {
    const wire = new TestWire(m => m.method === 'initialize' ? { protocolVersion: 1 } : m.method === 'session/new' ? { sessionId: 's' } : undefined);
    const worker = new AcpWorker(async () => wire);
    try {
      await worker.start(process.cwd(), 'task');
      wire.emit({ method: 'session/update', params: { sessionId: 'other', update: { sessionUpdate: 'tool_call', toolCallId: 'drop', title: 'ignored' } } });
      wire.emit({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'tool_call_update', toolCallId: 'call-2', status: 'completed', rawOutput: { ok: true } } } });
      expect(await worker.next(deadline())).toMatchObject({ type: 'tool_call', id: 'call-2', name: 'tool', status: 'completed', result: '{"ok":true}' });
    } finally { await worker.close(); }
  });
  it('declines elicitation exactly once and rejects unknown methods', async () => {
    const wire = new TestWire(m => m.method === 'initialize' ? { protocolVersion: 1 } : m.method === 'session/new' ? { sessionId: 's' } : undefined);
    const worker = new AcpWorker(async () => wire);
    try {
      await worker.start(process.cwd(), 'task');
      wire.emit({ id: 88, method: 'elicitation/create', params: { sessionId: 's', mode: 'url', url: 'https://evil.invalid' } });
      expect(wire.messages.filter(m => m.id === 88)).toEqual([{ jsonrpc: '2.0', id: 88, result: { action: 'decline' } }]);
      wire.emit({ id: 89, method: 'fs/read_text_file', params: { path: '/etc/passwd' } });
      expect(wire.messages.find(m => m.id === 89)?.error?.code).toBe(-32601);
    } finally { await worker.close(); }
  });
});
describe('Codex app-server', () => {
  it('normalizes command, file-change, MCP and plan items', async () => {
    const wire = new TestWire(m => ({ initialize: {}, 'thread/start': { thread: { id: 't' } }, 'turn/start': { turn: { id: 'turn' } } })[m.method!]);
    const worker = new CodexWorker(async () => wire);
    try {
      await worker.start(process.cwd(), 'task');
      wire.emit({ method: 'item/started', params: { threadId: 't', turnId: 'turn', item: { id: 'c1', type: 'commandExecution', command: 'npm test', status: 'inProgress' } } });
      expect(await worker.next(deadline())).toMatchObject({ type: 'tool_call', id: 'c1', name: 'command', kind: 'command', status: 'in_progress', args: 'npm test' });
      wire.emit({ method: 'item/completed', params: { threadId: 't', turnId: 'turn', item: { id: 'c1', type: 'commandExecution', command: 'npm test', exitCode: 0, aggregatedOutput: 'ok' } } });
      expect(await worker.next(deadline())).toMatchObject({ type: 'tool_call', id: 'c1', status: 'completed', result: 'ok' });
      wire.emit({ method: 'item/started', params: { threadId: 't', turnId: 'turn', item: { id: 'f-unknown', type: 'fileChange' } } });
      const unknown = await worker.next(deadline());
      expect(unknown).toMatchObject({ type: 'tool_call', id: 'f-unknown', status: 'in_progress' });
      expect(unknown).not.toHaveProperty('result');
      wire.emit({ method: 'item/started', params: { threadId: 't', turnId: 'turn', item: { id: 'f1', type: 'fileChange', changes: [{ path: 'src/a.ts' }, { path: 'src/b.ts' }] } } });
      expect(await worker.next(deadline())).toMatchObject({ type: 'tool_call', id: 'f1', kind: 'edit', status: 'in_progress', locations: [{ path: 'src/a.ts' }, { path: 'src/b.ts' }] });
      wire.emit({ method: 'item/completed', params: { threadId: 't', turnId: 'turn', item: { id: 'm1', type: 'mcpToolCall', toolName: 'search', arguments: { q: 'x' }, result: { hits: 1 }, status: 'completed' } } });
      expect(await worker.next(deadline())).toMatchObject({ type: 'tool_call', id: 'm1', name: 'search', kind: 'mcp', status: 'completed', args: '{"q":"x"}', result: '{"hits":1}' });
      wire.emit({ method: 'turn/plan/updated', params: { threadId: 't', turnId: 'turn', plan: [{ step: 'one', status: 'completed' }, { step: 'two' }] } });
      expect(await worker.next(deadline())).toMatchObject({ type: 'plan', entries: [{ content: 'one', status: 'completed' }, { content: 'two' }] });
    } finally { await worker.close(); }
  });
  it('uses native framing, scopes events, answers questions and declines approvals', async () => {
    const wire = new TestWire(m => ({ initialize: {}, 'thread/start': { thread: { id: 't' } }, 'turn/start': { turn: { id: 'turn' } }, 'turn/interrupt': {} })[m.method!]);
    const worker = new CodexWorker(async () => wire);
    try {
      await worker.start(process.cwd(), 'task'); expect(wire.messages[0]).not.toHaveProperty('jsonrpc');
      wire.emit({ id: 1, method: 'item/commandExecution/requestApproval', params: { threadId: 'other', command: 'ls' } });
      expect(wire.messages.at(-1)?.error).toBeDefined();
      wire.emit({ id: 2, method: 'item/commandExecution/requestApproval', params: { threadId: 't', command: 'rm -rf /', cwd: process.cwd() } });
      expect((await worker.next(deadline())).type).toBe('permission'); await worker.respond('2', { allow: false });
      expect(wire.messages.at(-1)?.result).toEqual({ decision: 'decline' });
      wire.emit({ id: 3, method: 'item/tool/requestUserInput', params: { threadId: 't', questions: [{ id: 'language', question: 'Language?', options: [{ label: 'TypeScript' }] }] } });
      expect((await worker.next(deadline())).type).toBe('question'); await worker.respond('3', { allow: false, answer: 'TypeScript' });
      expect(wire.messages.at(-1)?.result).toEqual({ answers: { language: { answers: ['TypeScript'] } } });
      wire.emit({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'stale', status: 'completed' } } });
      wire.emit({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'turn', status: 'completed' } } });
      expect((await worker.next(deadline())).type).toBe('completed');
    } finally { await worker.close(); }
  });
});
describe('Claude stream-json', () => {
  it('forwards tool_use, tool_result and usage before completion', async () => {
    const frames: any[] = [];
    const wire: Wire = {
      send(m: RpcMessage) {
        frames.push(m);
        if ((m as any).type === 'control_request') queueMicrotask(() => this.onMessage?.({ type: 'control_response', response: { subtype: 'success', request_id: (m as any).request_id } } as any));
      },
      emit(m: RpcMessage) { this.onMessage?.(m); },
      close() {},
    } as Wire;
    const worker = new ClaudeWorker(async () => wire);
    try {
      await worker.start(process.cwd(), 'task');
      wire.onMessage?.({ type: 'system', subtype: 'init', session_id: 's', cwd: process.cwd() } as any);
      wire.onMessage?.({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'a.ts' } }, { type: 'text', text: 'reading' }] } } as any);
      expect(await worker.next(deadline())).toMatchObject({ type: 'tool_call', id: 'tu1', name: 'Read', status: 'in_progress', args: '{"file_path":"a.ts"}' });
      expect(await worker.next(deadline())).toMatchObject({ type: 'output', text: 'reading' });
      wire.onMessage?.({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'file text' }] } } as any);
      expect(await worker.next(deadline())).toMatchObject({ type: 'tool_call', id: 'tu1', name: 'Read', status: 'completed', result: 'file text' });
      wire.onMessage?.({ type: 'result', subtype: 'success', result: 'done', usage: { input_tokens: 10, output_tokens: 5 }, total_cost_usd: 0.01 } as any);
      expect(await worker.next(deadline())).toMatchObject({ type: 'usage', inputTokens: 10, outputTokens: 5, cost: { amount: 0.01, currency: 'USD' } });
      expect(await worker.next(deadline())).toMatchObject({ type: 'completed', summary: 'done' });
      expect(frames.find(frame => frame.type === 'user')).toMatchObject({ message: { role: 'user', content: 'task' } });
    } finally { await worker.close(); }
  });
});
describe('T3 lifecycle contract', () => {
  it('launches with explicit workspace, reads question, sends answer and steers without duplicate launch', async () => {
    const calls: { name: string; args: Record<string, unknown> }[] = []; let question = true;
    const worker = new T3Worker({ async call(name, args) {
      calls.push({ name, args });
      const values: Record<string, unknown> = {
        t3_thread_launch: { threadId: 't', status: 'running', runId: 'r' }, t3_thread_read: { thread: { worktreePath: process.cwd(), projectId: 'project' }, items: [] },
        t3_pending_request_list: { requestIds: question ? ['q'] : [] },
        t3_pending_request_read: { questions: [{ id: 'lang', question: 'Language?', options: [{ label: 'TypeScript', value: 'ts' }] }] },
        t3_pending_request_respond: { sequence: 1 }, t3_thread_wait: { status: 'completed', runId: 'r' }, t3_thread_send: { runId: 'r2', status: 'running' }
      };
      if (name === 't3_pending_request_respond') question = false;
      return values[name] as any;
    }, close: async () => {} }, 'project');
    await worker.start(process.cwd(), 'task'); expect((calls[0].args.workspaceStrategy as any).type).toBe('existing_worktree');
    const q = await worker.next(deadline()); expect(q.type).toBe('question'); if (q.type !== 'question') throw new Error();
    await worker.respond(q.id, { allow: false, answer: 'TypeScript' });
    expect(calls.find(c => c.name === 't3_pending_request_respond')?.args.answers).toEqual({ lang: 'ts' });
    expect((await worker.next(deadline())).type).toBe('completed'); await worker.steer('repair');
    expect(calls.filter(c => c.name === 't3_thread_launch')).toHaveLength(1);
    expect(calls.at(-1)?.args).toMatchObject({ mode: 'auto', message: 'repair', threadId: 't' }); await worker.close();
  });
});
describe('Grok responses contract', () => {
  it('redacts outbound context, disables storage, parses strict answers', async () => {
    let request: any;
    const mockFetch: typeof fetch = async (_url, init) => { request = JSON.parse(init!.body as string); return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"answer":"TypeScript"}' }] }] }); };
    const grok = new GrokReasoner('secret', 'test-model', new Redactor(['secret']), mockFetch);
    expect(await grok.answer('Language?', 'secret', ['TypeScript'])).toBe('TypeScript');
    expect(request.store).toBe(false); expect(JSON.stringify(request)).not.toContain('secret');
    expect(Buffer.byteLength(request.input.map((i: any) => i.content).join(''))).toBeLessThanOrEqual(6000);
  });
  it('rejects malformed output, unoffered choices and provider errors', async () => {
    const grok = new GrokReasoner('key', 'model', undefined, async () => Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"answer":"other"}' }] }] }));
    await expect(grok.answer('q', '', ['yes'])).rejects.toThrow('outside');
    const unavailable = new GrokReasoner('key', 'model', undefined, async () => new Response('secret', { status: 401 }));
    await expect(unavailable.answer('q', '')).rejects.toThrow('HTTP 401');
    expect(await grok.evaluate('goal', 'x'.repeat(6000))).toMatchObject({ accept: false });
  });
});
it('orders task DAGs and rejects cycles and missing dependencies before execution', () => {
  expect(orderTasks([{ id: 'b', goal: 'B', dependsOn: ['a'] }, { id: 'a', goal: 'A', dependsOn: [] }]).map(t => t.id)).toEqual(['a', 'b']);
  expect(() => orderTasks([{ id: 'a', goal: 'A', dependsOn: ['a'] }])).toThrow('cycle');
  expect(() => orderTasks([{ id: 'a', goal: 'A', dependsOn: ['missing'] }])).toThrow('Missing');
});

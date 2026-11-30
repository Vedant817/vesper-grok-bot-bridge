import { describe, expect, it } from 'vitest';
import { AcpWorker } from '../src/adapters/acp.js';
import { CodexWorker } from '../src/adapters/codex.js';
import { ClaudeWorker } from '../src/adapters/claude.js';
import { resolveExecutable } from '../src/bridge/provider.js';
import type { RpcMessage, Wire } from '../src/rpc.js';
import { StdioWire } from '../src/rpc.js';
import { Redactor } from '../src/safety.js';
import { mkdtemp, mkdir, symlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { scopedPath } from '../src/adapters/scoped-path.js';

class WireFixture implements Wire {
  messages: any[] = [];
  onMessage?: (m: RpcMessage) => void;
  onClose?: (e: Error) => void;
  constructor(readonly reply: (m: any) => any) {}
  send(m: any): void { this.messages.push(m); const r = this.reply(m); if (r !== undefined) queueMicrotask(() => this.onMessage?.(m.type === 'control_request' ? r : { id: m.id, result: r })); }
  emit(m: any): void { this.onMessage?.(m); }
  close(): void {}
}
const signal = () => AbortSignal.timeout(1000);
describe('portable native sessions', () => {
  it.each(['assistant', 'user'])('fails closed if Claude %s metadata redaction throws on the real stdio transport', async type => {
    class FailingRedactor extends Redactor { override json(): string { throw new Error('synthetic redaction failure'); } }
    const script = `
      const lines = require('node:readline').createInterface({ input: process.stdin });
      const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
      lines.on('line', line => {
        const m = JSON.parse(line);
        if (m.type === 'control_request') send({ type: 'control_response', response: { request_id: m.request_id, subtype: 'success' } });
        else if (m.type === 'user') send({ type: ${JSON.stringify(type)}, message: { content: [{ type: ${JSON.stringify(type === 'assistant' ? 'tool_use' : 'tool_result')}, id: 'tool', tool_use_id: 'tool', name: 'command', content: 'opaque owner value' }] } });
      });
    `;
    const worker = new ClaudeWorker(async cwd => new StdioWire(process.execPath, ['-e', script], cwd), undefined, new FailingRedactor());
    try {
      await worker.start(process.cwd(), 'task');
      await expect(worker.next(AbortSignal.timeout(3000))).rejects.toThrow('Invalid JSON-RPC frame');
      await expect(worker.steer('replacement')).rejects.toThrow('closed');
    } finally { await worker.close(); }
  });
  it('rejects dangling directory symlinks instead of climbing past them', async () => {
    const fixture = await mkdtemp(join(tmpdir(), 'bridge-scope-regression-'));
    try {
      const cwd = join(fixture, 'worktree'); await mkdir(cwd);
      await symlink(join(fixture, 'outside-missing'), join(cwd, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
      expect(scopedPath(cwd, join(cwd, 'escape', 'new.txt'))).toBe(false);
      expect(scopedPath(cwd, join(cwd, 'ordinary-missing', 'new.txt'))).toBe(true);
    } finally { await rm(fixture, { recursive: true, force: true }); }
  });
  it('pins the Codex requested model and rejects an ignored model', async () => {
    const wire = new WireFixture(m => m.method === 'initialize' ? {} : m.method === 'thread/start' ? { thread: { id: 't' }, model: 'wrong' } : undefined);
    const worker = new CodexWorker(async () => wire, { model: 'exact' });
    try {
      await expect(worker.start(process.cwd(), 'task')).rejects.toThrow('confirm requested model');
      expect(wire.messages.find(m => m.method === 'thread/start').params.model).toBe('exact');
      expect(wire.messages.some(m => m.method === 'turn/start')).toBe(false);
    } finally { await worker.close(); }
  });
  it('validates persisted Codex cwd before resume and never starts a replacement', async () => {
    const wire = new WireFixture(m => m.method === 'initialize' ? {} : m.method === 'thread/read' ? { thread: { cwd: '/wrong' } } : undefined);
    const worker = new CodexWorker(async () => wire, { resumeId: 'saved', model: 'exact' });
    try { await expect(worker.start(process.cwd(), 'task')).rejects.toThrow('directory mismatch'); expect(wire.messages.map(m => m.method)).not.toContain('thread/resume'); }
    finally { await worker.close(); }
  });
  it('binds Codex file approval to actual in-worktree change evidence and rejects opaque scope', async () => {
    const wire = new WireFixture(m => ({ initialize: {}, 'thread/start': { thread: { id: 't' } }, 'turn/start': { turn: { id: 'turn' } } })[m.method as string]);
    const worker = new CodexWorker(async () => wire);
    try {
      await worker.start(process.cwd(), 'task');
      wire.emit({ method: 'item/started', params: { threadId: 't', turnId: 'turn', item: { id: 'edit', type: 'fileChange', changes: [{ path: 'bridge-test-new.txt', kind: { type: 'add' }, diff: '+test' }] } } });
      wire.emit({ id: 4, method: 'item/fileChange/requestApproval', params: { threadId: 't', turnId: 'turn', itemId: 'edit' } });
      expect(await worker.next(signal())).toMatchObject({ type: 'tool_call', id: 'edit', kind: 'edit', status: 'in_progress', locations: [{ path: 'bridge-test-new.txt' }] });
      expect(await worker.next(signal())).toMatchObject({ type: 'permission', request: { cwd: process.cwd(), description: expect.stringContaining('+test') } });
      await worker.respond('4', { allow: false });
      wire.emit({ id: 5, method: 'item/fileChange/requestApproval', params: { threadId: 't', turnId: 'turn', itemId: 'unknown' } });
      const unknown = await worker.next(signal()); expect(unknown.type === 'permission' && unknown.request.cwd).toBeUndefined();
      wire.emit({ method: 'item/started', params: { threadId: 't', turnId: 'turn', item: { id: 'outside', type: 'fileChange', changes: [{ path: '../outside.txt', kind: { type: 'add' }, diff: '+test' }] } } });
      wire.emit({ id: 6, method: 'item/fileChange/requestApproval', params: { threadId: 't', turnId: 'turn', itemId: 'outside' } });
      expect(await worker.next(signal())).toMatchObject({ type: 'tool_call', id: 'outside', locations: [{ path: '../outside.txt' }] });
      const outside = await worker.next(signal()); expect(outside.type === 'permission' && outside.request.cwd).toBeUndefined();
    } finally { await worker.close(); }
  });
  it('loads ACP sessions and selects an advertised model before prompting', async () => {
    const wire = new WireFixture(m => ({ initialize: { protocolVersion: 1, agentCapabilities: { loadSession: true } }, 'session/load': { models: { availableModels: [{ modelId: 'exact' }] } }, 'session/set_model': {}, 'session/prompt': { stopReason: 'end_turn' } })[m.method as string]);
    const worker = new AcpWorker(async () => wire, { resumeId: 'saved', model: 'exact' });
    try {
      await worker.start(process.cwd(), 'task'); expect(worker.nativeSessionId).toBe('saved');
      expect(wire.messages.filter(m => m.method).map(m => m.method)).toEqual(['initialize', 'session/load', 'session/set_model', 'session/prompt']);
      expect((await worker.next(signal())).type).toBe('completed');
    } finally { await worker.close(); }
  });
  it('refuses unsupported ACP resume and unadvertised models', async () => {
    const wire = new WireFixture(m => m.method === 'initialize' ? { protocolVersion: 1 } : m.method === 'session/new' ? { sessionId: 'new' } : undefined);
    const resumed = new AcpWorker(async () => wire, { resumeId: 'saved' });
    await expect(resumed.start(process.cwd(), 'task')).rejects.toThrow('session loading'); await resumed.close();
    const fresh = new AcpWorker(async () => wire, { model: 'missing' });
    await expect(fresh.start(process.cwd(), 'task')).rejects.toThrow('model is unavailable'); await fresh.close();
  });
  it('does not attach trusted cwd to ACP file mutations without scoped locations', async () => {
    const wire = new WireFixture(m => m.method === 'initialize' ? { protocolVersion: 1 } : m.method === 'session/new' ? { sessionId: 's' } : undefined);
    const worker = new AcpWorker(async () => wire);
    try {
      await worker.start(process.cwd(), 'task');
      for (const [id, toolCall] of [[1, { kind: 'edit' }], [2, { kind: 'edit', locations: [{ path: '../outside.txt' }] }]] as const) {
        wire.emit({ id, method: 'session/request_permission', params: { sessionId: 's', toolCall } });
        const event = await worker.next(signal()); expect(event.type === 'permission' && event.request.cwd).toBeUndefined();
      }
    } finally { await worker.close(); }
  });
  it('responds to native Claude permissions/questions and supports sequential prompts', async () => {
    const wire = new WireFixture(m => m.request?.subtype === 'initialize' ? { type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } } : undefined);
    const worker = new ClaudeWorker(async () => wire);
    try {
      await worker.start(process.cwd(), 'task');
      wire.emit({ type: 'system', subtype: 'init', session_id: 'native', cwd: process.cwd() });
      wire.emit({ type: 'control_request', request_id: 'outside', request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: '../outside.txt', content: 'unsafe' } } });
      const outside = await worker.next(signal()); expect(outside.type === 'permission' && outside.request.cwd).toBeUndefined();
      await worker.respond('outside', { allow: false });
      wire.emit({ type: 'control_request', request_id: 'permission', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf /' } } });
      expect(await worker.next(signal())).toMatchObject({ type: 'permission', request: { command: 'rm -rf /' } });
      await worker.respond('permission', { allow: false });
      expect(wire.messages.at(-1).response.response.behavior).toBe('deny');
      wire.emit({ type: 'control_request', request_id: 'question', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions: [{ question: 'Language?', options: [{ label: 'TS' }] }] } } });
      expect((await worker.next(signal())).type).toBe('question'); await worker.respond('question', { allow: false, answer: 'TS' });
      expect(wire.messages.at(-1).response.response.updatedInput.answers).toEqual({ 'Language?': 'TS' });
      await expect(worker.respond('question', { allow: true })).rejects.toThrow('already answered');
      wire.emit({ type: 'result', subtype: 'success', result: 'done', is_error: false });
      expect((await worker.next(signal())).type).toBe('completed'); expect(worker.nativeSessionId).toBe('native');
      await worker.steer('follow-up'); expect(wire.messages.at(-1)).toMatchObject({ type: 'user', session_id: 'native', message: { content: 'follow-up' } });
    } finally { await worker.close(); }
  });
  it('never executes Windows shell wrappers as native executables', async () => {
    expect(await resolveExecutable('C:/unavailable-bridge-test/unsafe.cmd')).toBeUndefined();
  });
  it.runIf(process.platform === 'win32')('resolves an npm-only client to its declared JavaScript entrypoint', async () => {
    const root = await mkdtemp(join(tmpdir(), 'bridge-npm-bin-'));
    const packageDir = join(root, 'node_modules', '@anthropic-ai', 'claude-code');
    await mkdir(packageDir, { recursive: true });
    await writeFile(join(packageDir, 'package.json'), JSON.stringify({ name: '@anthropic-ai/claude-code', bin: { claude: 'cli.js' } }));
    await writeFile(join(packageDir, 'cli.js'), '');
    const saved = { PATH: process.env.PATH, USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA };
    process.env.PATH = root; process.env.USERPROFILE = root; process.env.APPDATA = join(root, 'appdata');
    try {
      expect(await resolveExecutable('claude')).toEqual({ executable: process.execPath, args: [join(packageDir, 'cli.js')] });
    } finally {
      process.env.PATH = saved.PATH; process.env.USERPROFILE = saved.USERPROFILE; process.env.APPDATA = saved.APPDATA;
      await rm(root, { recursive: true, force: true });
    }
  });
  it.runIf(process.platform === 'win32')('rejects a package bin that escapes its own package directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'bridge-npm-escape-'));
    const packageDir = join(root, 'node_modules', '@anthropic-ai', 'claude-code');
    await mkdir(packageDir, { recursive: true });
    await writeFile(join(packageDir, 'package.json'), JSON.stringify({ name: '@anthropic-ai/claude-code', bin: { claude: '../../../escape.js' } }));
    await writeFile(join(root, 'escape.js'), '');
    const saved = { PATH: process.env.PATH, USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA };
    process.env.PATH = root; process.env.USERPROFILE = root; process.env.APPDATA = join(root, 'appdata');
    try {
      expect(await resolveExecutable('claude')).toBeUndefined();
    } finally {
      process.env.PATH = saved.PATH; process.env.USERPROFILE = saved.USERPROFILE; process.env.APPDATA = saved.APPDATA;
      await rm(root, { recursive: true, force: true });
    }
  });
});

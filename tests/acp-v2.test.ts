import { describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { AcpWorker } from '../src/adapters/acp.js';
import { probeAcp } from '../src/bridge/acp-discovery.js';
import { StdioWire } from '../src/rpc.js';
import type { RpcMessage, Wire } from '../src/rpc.js';
import { classifyPermission, Redactor } from '../src/safety.js';

const deadline = () => AbortSignal.timeout(3000);
const connect = async (cwd: string, fixture: string) => new StdioWire(process.execPath, [resolve(fixture)], cwd);

class V2Wire implements Wire {
  messages: RpcMessage[] = [];
  onMessage?: (message: RpcMessage) => void;
  onClose?: (error: Error) => void;
  resumeState: string | undefined = 'idle';
  resumePermission = false;
  send(message: RpcMessage): void {
    this.messages.push(message);
    if (message.method === 'initialize') queueMicrotask(() => this.onMessage?.({ id: message.id, result: { protocolVersion: 2, capabilities: { session: {} } } }));
    if (message.method === 'session/new') queueMicrotask(() => this.onMessage?.({ id: message.id, result: { sessionId: 's' } }));
    if (message.method === 'session/resume') queueMicrotask(() => {
      if (this.resumeState) this.update({ sessionUpdate: 'state_update', state: this.resumeState });
      if (this.resumePermission) this.permission('restored', { type: 'command', command: 'npm test', cwd: process.cwd() });
      this.onMessage?.({ id: message.id, result: { sessionId: 's' } });
    });
  }
  update(update: Record<string, unknown>): void { this.onMessage?.({ method: 'session/update', params: { sessionId: 's', update } }); }
  permission(id: string, subject: unknown): void { this.onMessage?.({ id, method: 'session/request_permission', params: { sessionId: 's', title: 'Continue operation', subject, options: [{ optionId: 'yes', kind: 'allow_once' }] } }); }
  close(): void {}
}

describe('ACP v2 preview adapter', () => {
  it('catches an invalid v2 acceptance result and emits a failed event', async () => {
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire, { version: 2 });
    try {
      await worker.start(process.cwd(), 'task');
      const prompt = wire.messages.find(message => message.method === 'session/prompt')!;
      wire.onMessage?.({ id: prompt.id, result: {} });
      expect(await worker.next(deadline())).toMatchObject({ type: 'failed', error: expect.stringContaining('Invalid ACP v2 prompt result') });
    } finally { await worker.close(); }
  });
  it.each(['chunks', 'whole message'])('redacts a secret in v2 %s before the final buffered flush', async mode => {
    const secret = 'opaque-v2-owner-' + 'q'.repeat(100);
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire, { version: 2, redactor: new Redactor([secret]) });
    try {
      await worker.start(process.cwd(), 'task');
      wire.update({ sessionUpdate: 'state_update', state: 'running' });
      if (mode === 'chunks') {
        for (const text of [secret.slice(0, 20), secret.slice(20)]) wire.update({ sessionUpdate: 'agent_message_chunk', messageId: 'message', content: { type: 'text', text } });
      } else {
        wire.update({ sessionUpdate: 'agent_message', messageId: 'message', content: [{ type: 'text', text: 'superseded draft' }] });
        wire.update({ sessionUpdate: 'agent_message', messageId: 'message', content: [{ type: 'text', text: secret }] });
      }
      wire.update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' });
      expect(await worker.next(deadline())).toEqual({ type: 'output', text: '[REDACTED]' });
    } finally { await worker.close(); }
  });
  it('does not release an accepted but unconfirmed v2 mutation for another prompt', async () => {
    vi.useFakeTimers();
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire, { version: 2 });
    try {
      await worker.start(process.cwd(), 'task');
      const prompt = wire.messages.find(message => message.method === 'session/prompt')!;
      wire.onMessage?.({ id: prompt.id, result: { messageId: 'accepted' } });
      await vi.advanceTimersByTimeAsync(600000);
      await expect(worker.steer('replacement')).rejects.toThrow('already active');
      await worker.cancel();
      expect(wire.messages.some(message => message.method === 'session/cancel')).toBe(true);
      expect(wire.messages.filter(message => message.method === 'session/prompt')).toHaveLength(1);
    } finally { await worker.close(); vi.useRealTimers(); }
  });
  it('does not silently upgrade a v1 request to v2', async () => {
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire);
    try {
      await expect(worker.start(process.cwd(), 'task')).rejects.toThrow('protocol version');
      expect(wire.messages.some(message => message.method === 'session/new')).toBe(false);
    } finally { await worker.close(); }
  });
  it('does not complete an unacknowledged prompt from an initial idle snapshot', async () => {
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire, { version: 2 });
    try {
      await worker.start(process.cwd(), 'first');
      wire.update({ sessionUpdate: 'state_update', state: 'idle' });
      await expect(worker.steer('second')).rejects.toThrow('already active');
      wire.update({ sessionUpdate: 'state_update', state: 'running' });
      wire.update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' });
      expect(await worker.next(deadline())).toMatchObject({ type: 'completed' });
      expect(wire.messages.filter(message => message.method === 'session/prompt')).toHaveLength(1);
    } finally { await worker.close(); }
  });

  it('preserves v2 command subjects and refuses unknown permission scope', async () => {
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire, { version: 2 });
    try {
      await worker.start(process.cwd(), 'task');
      wire.permission('destructive', { type: 'command', command: 'rm -rf /', cwd: process.cwd() });
      const command = await worker.next(deadline());
      if (command.type !== 'permission') throw new Error('permission missing');
      expect(command.request.command).toBe('rm -rf /');
      expect(classifyPermission(command.request, process.cwd()).risk).toBe('blocked');
      wire.permission('unknown', { type: '_future', details: 'owner scope unavailable' });
      const unknown = await worker.next(deadline());
      if (unknown.type !== 'permission') throw new Error('permission missing');
      expect(classifyPermission(unknown.request, process.cwd()).risk).toBe('blocked');
    } finally { await worker.close(); }
  });

  it('applies whole-message replacements and later chunks before emitting final v2 text', async () => {
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire, { version: 2 });
    try {
      await worker.start(process.cwd(), 'task');
      wire.update({ sessionUpdate: 'state_update', state: 'running' });
      wire.update({ sessionUpdate: 'agent_message_chunk', messageId: 'm', content: { type: 'text', text: 'Earlier chunk' } });
      wire.update({ sessionUpdate: 'agent_message', messageId: 'm', content: [{ type: 'text', text: 'Draft' }] });
      wire.update({ sessionUpdate: 'agent_message', messageId: 'm', content: [{ type: 'text', text: 'Final answer' }] });
      wire.update({ sessionUpdate: 'agent_message_chunk', messageId: 'm', content: { type: 'text', text: '!' } });
      wire.update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' });
      expect(await worker.next(deadline())).toEqual({ type: 'output', text: 'Final answer!' });
      expect(await worker.next(deadline())).toMatchObject({ type: 'completed' });
    } finally { await worker.close(); }
  });

  it('retains omitted v2 tool-call fields across metadata upserts', async () => {
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire, { version: 2 });
    try {
      await worker.start(process.cwd(), 'task');
      wire.update({ sessionUpdate: 'tool_call_update', toolCallId: 'tool', title: 'Read', kind: 'read', status: 'completed' });
      wire.update({ sessionUpdate: 'tool_call_update', toolCallId: 'tool', rawOutput: 'result' });
      expect(await worker.next(deadline())).toMatchObject({ type: 'tool_call', kind: 'read', status: 'completed' });
      expect(await worker.next(deadline())).toMatchObject({ type: 'tool_call', kind: 'read', status: 'completed', result: 'result' });
    } finally { await worker.close(); }
  });

  it('fails explicitly when v2 buffered output exceeds the text budget', async () => {
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire, { version: 2 });
    try {
      await worker.start(process.cwd(), 'task');
      wire.update({ sessionUpdate: 'state_update', state: 'running' });
      wire.update({ sessionUpdate: 'agent_message', messageId: 'large', content: [{ type: 'text', text: 'x'.repeat(65537) }] });
      expect(await worker.next(deadline())).toMatchObject({ type: 'failed', error: expect.stringContaining('output limit') });
    } finally { await worker.close(); }
  });

  it.each(['running', 'requires_action', 'unknown', undefined])('does not submit a new prompt after resuming %s foreground state', async state => {
    const wire = new V2Wire(); wire.resumeState = state;
    const worker = new AcpWorker(async () => wire, { version: 2, resumeId: 's' });
    try {
      await expect(worker.start(process.cwd(), 'new task')).rejects.toThrow('idle');
      expect(wire.messages.some(message => message.method === 'session/prompt')).toBe(false);
    } finally { await worker.close(); }
  });

  it('captures the required idle snapshot before the resume response', async () => {
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire, { version: 2, resumeId: 's' });
    try {
      await worker.start(process.cwd(), 'new task');
      wire.update({ sessionUpdate: 'state_update', state: 'running' });
      wire.update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' });
      expect(await worker.next(deadline())).toMatchObject({ type: 'completed' });
      expect(wire.messages.filter(message => message.method === 'session/prompt')).toHaveLength(1);
    } finally { await worker.close(); }
  });

  it('maps prompt acknowledgement, state updates, upserts and plan updates', async () => {
    const worker = new AcpWorker(cwd => connect(cwd, 'tests/fixtures/acp-v2-agent.mjs'), { version: 2 });
    try {
      await worker.start(process.cwd(), 'Inspect code');
      expect(worker.nativeSessionId).toBe('v2-session');
      const events = [];
      for (let index = 0; index < 10; index++) {
        const event = await worker.next(deadline());
        events.push(event);
        if (event.type === 'completed' || event.type === 'failed') break;
      }
      expect(events.map(event => event.type)).toEqual(['tool_call', 'plan', 'output', 'completed']);
      expect(events[2]).toMatchObject({ type: 'output', text: 'v2 ready' });
      expect(events[0]).toMatchObject({ type: 'tool_call', id: 'v2-call-1', name: 'Read fixture', status: 'completed', locations: [{ path: 'README.md', line: 1 }] });
      expect(events[1]).toMatchObject({ type: 'plan', entries: [{ content: 'Inspect', status: 'completed' }] });
    } finally { await worker.close(); }
  });

  it('refuses to silently downgrade an explicit v2 request', async () => {
    const worker = new AcpWorker(cwd => connect(cwd, 'tests/fixtures/acp-agent.mjs'), { version: 2 });
    try {
      await expect(worker.start(process.cwd(), 'Inspect code')).rejects.toThrow('ACP v2 requested');
    } finally { await worker.close(); }
  });

  it('probes v2 capabilities and info without creating a session', async () => {
    const discovery = await probeAcp(
      () => new StdioWire(process.execPath, [resolve('tests/fixtures/acp-v2-agent.mjs')], process.cwd()),
      30000,
      2,
    );
    expect(discovery).toMatchObject({
      protocolVersion: 2,
      agentInfo: { name: 'acp-v2-fixture', title: 'ACP v2 fixture' },
      capabilities: { loadSession: true, resume: true },
      authentication: 'not_checked',
    });
  });

  it('releases completed-turn tool entries across turns and evicts settled entries before enforcing the active cap', async () => {
    const wire = new V2Wire(), worker = new AcpWorker(async () => wire, { version: 2 });
    try {
      await worker.start(process.cwd(), 'turn 1');
      wire.update({ sessionUpdate: 'state_update', state: 'running' });
      for (let i = 0; i < 150; i++) {
        wire.update({ sessionUpdate: 'tool_call', toolCallId: `t1-${i}`, title: 'Read', kind: 'read', status: 'completed' });
        await worker.next(deadline());
      }
      wire.update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' });
      expect((await worker.next(deadline())).type).toBe('completed');

      await worker.steer('turn 2');
      wire.update({ sessionUpdate: 'state_update', state: 'running' });
      for (let i = 0; i < 205; i++) {
        wire.update({ sessionUpdate: 'tool_call', toolCallId: `t2-${i}`, title: 'Read', kind: 'read', status: 'completed' });
        await worker.next(deadline());
      }
      wire.update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' });
      expect((await worker.next(deadline())).type).toBe('completed');

      await worker.steer('turn 3');
      wire.update({ sessionUpdate: 'state_update', state: 'running' });
      for (let i = 0; i < 200; i++) {
        wire.update({ sessionUpdate: 'tool_call', toolCallId: `t3-${i}`, title: 'Run', kind: 'execute', status: 'in_progress' });
        await worker.next(deadline());
      }
      wire.update({ sessionUpdate: 'tool_call', toolCallId: 't3-overflow', title: 'Run', kind: 'execute', status: 'in_progress' });
      expect(await worker.next(deadline())).toMatchObject({ type: 'failed', error: expect.stringContaining('tool-call limit') });
    } finally { await worker.close(); }
  });
});

import { it, expect } from 'vitest';
import { T3Worker } from '../src/adapters/t3.js';
import { Redactor } from '../src/safety.js';

it('pins the launched T3 provider/model and refuses a silently substituted selection', async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const worker = new T3Worker({
    async call(name, args): Promise<any> { calls.push({ name, args }); if (name === 't3_thread_launch') return { threadId: 'thread', status: 'starting', modelSelection: { instanceId: 'wrong', model: 'other' } }; return {}; },
    async close() {}
  }, 'project', 'task', { instanceId: 'codex', model: 'exact-model' });
  await expect(worker.start(process.cwd(), 'task')).rejects.toThrow('did not confirm');
  expect(calls[0].args.modelSelection).toEqual({ instanceId: 'codex', model: 'exact-model' });
  expect(calls.some(c => c.name === 't3_thread_interrupt')).toBe(true);
});

it('refuses to resume a T3 session whose native model differs from the owner import', async () => {
  const calls: string[] = [];
  const worker = new T3Worker({
    async call(name): Promise<any> { calls.push(name); return { thread: { worktreePath: process.cwd(), providerInstanceId: 'codex', model: 'other-model', projectId: 'project' } }; },
    async close() {}
  }, 'project', 'task', { instanceId: 'codex', model: 'exact-model', resumeId: 'native-thread' });
  await expect(worker.start(process.cwd(), 'task')).rejects.toThrow('provider, model or project');
  expect(calls).toEqual(['t3_thread_read']);
});

it('refuses a T3 launch that reports another project', async () => {
  const calls: string[] = [];
  const worker = new T3Worker({
    async call(name): Promise<any> { calls.push(name); if (name === 't3_thread_launch') return { threadId: 'thread', projectId: 'other', status: 'starting', modelSelection: { instanceId: 'codex', model: 'exact-model' } }; return {}; },
    async close() {}
  }, 'project', 'task', { instanceId: 'codex', model: 'exact-model' });
  await expect(worker.start(process.cwd(), 'task')).rejects.toThrow('requested project');
  expect(calls).toContain('t3_thread_interrupt');
});
it.each([undefined, 'other', 'project'])('requires project evidence from the thread read when launch omits it (%s)', async projectId => {
  const calls: string[] = [];
  const worker = new T3Worker({
    async call(name): Promise<any> {
      calls.push(name);
      if (name === 't3_thread_launch') return { threadId: 'thread', status: 'running' };
      if (name === 't3_thread_read') return { thread: { worktreePath: process.cwd(), projectId } };
      return {};
    }, async close() {},
  }, 'project');
  try {
    if (projectId === 'project') await expect(worker.start(process.cwd(), 'task')).resolves.toBeUndefined();
    else { await expect(worker.start(process.cwd(), 'task')).rejects.toThrow('requested project'); expect(calls).toContain('t3_thread_interrupt'); }
  } finally { await worker.close(); }
});

it('bounds a large T3 completion summary', async () => {
  const worker = new T3Worker({
    async call(name): Promise<any> {
      if (name === 't3_thread_launch') return { threadId: 'thread', status: 'running', runId: 'run', projectId: 'project', modelSelection: { instanceId: 'codex', model: 'exact-model' } };
      if (name === 't3_thread_read') return { thread: { worktreePath: process.cwd() }, items: Array.from({ length: 100 }, (_, i) => ({ type: 'assistant_message', text: `item ${i} ${'x'.repeat(3000)}` })) };
      if (name === 't3_pending_request_list') return { requestIds: [] };
      if (name === 't3_thread_wait') return { status: 'completed', runId: 'run' };
      throw new Error('Unexpected call');
    }, async close() {}
  }, 'project', 'task', { instanceId: 'codex', model: 'exact-model' });
  await worker.start(process.cwd(), 'task');
  const event = await worker.next(AbortSignal.timeout(2000));
  expect(event.type).toBe('completed');
  if (event.type !== 'completed') throw new Error('completed missing');
  expect(event.summary.length).toBeLessThanOrEqual(12000);
  expect(event.summary).toContain('omitted by bridge payload budget');
  const kept = event.summary.split('\n').filter(line => line.startsWith('assistant_message:')).length;
  expect(event.summary).toContain(`[${100 - kept} item(s) omitted by bridge payload budget]`);
});

it.each(['text', 'nested', 'fallback'])('redacts owner secrets before the T3 %s completion budget', async shape => {
  const secret = 'opaque-owner-credential-' + 'q'.repeat(80);
  const text = 'x'.repeat(shape === 'fallback' ? 11960 : 1980) + secret;
  const items = shape === 'fallback' ? { text } : [{ type: 'assistant', ...(shape === 'nested' ? { message: { text } } : { text }) }];
  const worker = new T3Worker({
    async call(name): Promise<any> {
      if (name === 't3_thread_launch') return { threadId: 'thread', status: 'running' };
      if (name === 't3_thread_read') return { thread: { worktreePath: process.cwd(), projectId: 'project' }, items };
      if (name === 't3_pending_request_list') return { requestIds: [] };
      if (name === 't3_thread_wait') return { status: 'completed' };
      throw new Error('Unexpected call');
    }, async close() {},
  }, 'project', undefined, undefined, new Redactor([secret]));
  try {
    await worker.start(process.cwd(), 'task');
    const event = await worker.next(AbortSignal.timeout(2000));
    expect(event.type).toBe('completed');
    if (event.type !== 'completed') throw new Error('completion missing');
    expect(event.summary).not.toContain(secret.slice(0, 12));
    expect(event.summary).toContain('[REDACTED]');
    expect(event.summary.length).toBeLessThanOrEqual(12000);
  } finally { await worker.close(); }
});

it('recognizes questions that arrive during a T3 wait instead of misclassifying runtime approval', async () => {
  let lists = 0;
  const worker = new T3Worker({
    async call(name): Promise<any> {
      if (name === 't3_thread_launch') return { threadId: 'thread', status: 'running' };
      if (name === 't3_thread_read') return { thread: { worktreePath: process.cwd(), projectId: 'project', pendingRequestCount: 1 } };
      if (name === 't3_pending_request_list') return { requestIds: ++lists === 1 ? [] : ['question'] };
      if (name === 't3_thread_wait') return { status: 'waiting' };
      if (name === 't3_pending_request_read') return { questions: [{ id: 'q', question: 'Choose?', options: [], allowCustomAnswer: true }] };
      throw new Error('Unexpected call');
    }, async close() {}
  }, 'project');
  await worker.start(process.cwd(), 'task');
  expect(await worker.next(AbortSignal.timeout(2000))).toMatchObject({ type: 'question', question: 'Choose?', allowCustomAnswer: true });
});

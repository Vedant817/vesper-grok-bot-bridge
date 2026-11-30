import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { realpath } from 'node:fs/promises';
import type { Worker, WorkerEvent } from '../contracts.js';
import { git } from '../worktree.js';
import { t3Thread, type ToolCaller } from './mcp.js';
import { clip } from '../text.js';
import { Redactor } from '../safety.js';

/** T3 completion items can be large; keep a bounded, line-oriented summary. */
function summarizeT3Items(rawItems: unknown, redactor: Redactor, maxChars = 12000): string {
  // Redact whole values before either budget can split an exact owner secret.
  const items: unknown = JSON.parse(redactor.json(rawItems ?? []));
  if (!Array.isArray(items)) return clip(JSON.stringify(items ?? []), maxChars);
  const lines = items.map((item: any) => {
    const kind = String(item?.type ?? item?.role ?? 'item');
    const text = String(item?.text ?? item?.content ?? item?.message?.text ?? '');
    return `${kind}: ${clip(text, 2000)}`;
  });
  let output = '', omitted = 0;
  for (let index = 0; index < lines.length; index++) {
    const footerBudget = index < lines.length - 1 ? `\n[${lines.length} item(s) omitted by bridge payload budget]`.length : 0;
    if (output.length + lines[index].length + 1 + footerBudget > maxChars) { omitted = lines.length - index; break; }
    output += `${output ? '\n' : ''}${lines[index]}`;
  }
  return omitted ? `${output}\n[${omitted} item(s) omitted by bridge payload budget]` : output;
}

/** T3 pending-request tools expose questions, not runtime approvals. */
export class T3Worker implements Worker {
  private thread?: string;
  private run?: string | null;
  private requests = new Map<string, { requestId: string; questionId: string; options: { label: string; value?: string | null }[]; allowCustom: boolean }>();
  private events: WorkerEvent[] = [];
  private terminal = false;
  private stopped = false;
  constructor(private readonly mcp: ToolCaller, private readonly projectId: string, private readonly title = 'Supervised task', private readonly selection?: { instanceId: string; model: string; resumeId?: string }, private readonly redactor = new Redactor()) {}
  get nativeSessionId(): string | undefined { return this.thread; }
  async start(cwd: string, task: string): Promise<void> {
    const branch = await git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '');
    if (this.selection?.resumeId) {
      const read = await this.mcp.call('t3_thread_read', { threadId: this.selection.resumeId, limit: 1 });
      if (!read.thread?.worktreePath || await realpath(read.thread.worktreePath) !== await realpath(cwd)) throw new Error('T3 resume workspace mismatch');
      if (read.thread.providerInstanceId !== this.selection.instanceId || read.thread.model !== this.selection.model || read.thread.projectId !== this.projectId) throw new Error('T3 resume provider, model or project mismatch');
      this.thread = this.selection.resumeId;
      await this.send(task); return;
    }
    const result = t3Thread.parse(await this.mcp.call('t3_thread_launch', { projectId: this.projectId, title: this.title, message: task, ...(this.selection ? { modelSelection: { instanceId: this.selection.instanceId, model: this.selection.model } } : {}), runtimeMode: 'approval-required', workspaceStrategy: { type: 'existing_worktree', worktreePath: cwd, ...(branch ? { branch } : {}) } }));
    this.thread = result.threadId; this.run = result.runId;
    if (result.projectId && result.projectId !== this.projectId) { await this.cancel(); throw new Error('T3 did not confirm the requested project'); }
    if (this.selection && (result.modelSelection?.instanceId !== this.selection.instanceId || result.modelSelection?.model !== this.selection.model)) { await this.cancel(); throw new Error('T3 did not confirm requested provider and model'); }
    for (let attempt = 0; attempt < 40 && !this.stopped; attempt++) {
      const state = await this.mcp.call('t3_thread_read', { threadId: this.thread, limit: 1 });
      if (state.thread?.worktreePath) {
        if ((state.thread.projectId ?? result.projectId) !== this.projectId) { await this.cancel(); throw new Error('T3 did not confirm the requested project'); }
        if (await realpath(state.thread.worktreePath) === await realpath(cwd)) return;
        await this.cancel(); throw new Error('T3 workspace binding mismatch');
      }
      if (!['preparing', 'queued', 'starting'].includes(state.thread?.status)) break;
      await delay(250);
    }
    await this.cancel(); throw new Error('T3 workspace binding was not confirmed before preparation limit');
  }
  async next(signal: AbortSignal): Promise<WorkerEvent> {
    while (!signal.aborted && !this.stopped) {
      if (this.events.length) return this.events.shift()!;
      const pending = await this.mcp.call('t3_pending_request_list', { threadId: this.thread }, signal);
      if (!Array.isArray(pending.requestIds)) throw new Error('Invalid T3 pending request contract');
      for (const requestId of pending.requestIds) {
        if ([...this.requests.values()].some(q => q.requestId === requestId)) continue;
        const request = await this.mcp.call('t3_pending_request_read', { threadId: this.thread, requestId }, signal);
        if (!Array.isArray(request.questions) || request.questions.length !== 1 || request.questions[0].multiSelect) throw new Error('Unsupported T3 multi-question or multiselect request; no answer sent');
        const q = request.questions[0], id = `${requestId}:${q.id}`;
        this.requests.set(id, { requestId, questionId: q.id, options: q.options ?? [], allowCustom: q.allowCustomAnswer === true });
        this.events.push({ type: 'question', id, question: q.question, options: q.options?.map((o: any) => o.label), allowCustomAnswer: q.allowCustomAnswer === true });
      }
      if (this.events.length) continue;
      const state = await this.mcp.call('t3_thread_wait', { threadId: this.thread, ...(this.run ? { runId: this.run } : {}), timeoutMs: 1000 }, signal);
      if (state.runId) this.run = state.runId;
      if (state.status === 'waiting' && pending.requestIds.length === 0) {
        const read = await this.mcp.call('t3_thread_read', { threadId: this.thread, limit: 1 }, signal);
        if (read.thread?.pendingRequestCount > 0) {
          const current = await this.mcp.call('t3_pending_request_list', { threadId: this.thread }, signal);
          if (!Array.isArray(current.requestIds)) throw new Error('Invalid T3 pending request contract');
          if (current.requestIds.length) continue;
          return { type: 'failed', error: 'T3 runtime approval is pending; question-response MCP tools cannot approve it' };
        }
      }
      if (state.status === 'completed' && !this.terminal) {
        this.terminal = true;
        const read = await this.mcp.call('t3_thread_read', { threadId: this.thread, limit: 20, maxCharsPerItem: 3000 }, signal);
        return { type: 'completed', summary: summarizeT3Items(read.items, this.redactor) };
      }
      if (['failed', 'cancelled', 'interrupted', 'rolled_back'].includes(state.status)) return { type: 'failed', error: `T3 ${state.status}` };
      await delay(100, undefined, { signal });
    }
    throw signal.reason ?? new Error('T3 worker stopped');
  }
  async respond(id: string, response: { allow: boolean; answer?: string }): Promise<void> {
    const request = this.requests.get(id); if (!request) throw new Error('Unknown T3 question');
    if (response.answer === undefined) throw new Error('T3 question response requires answer; approvals unavailable');
    const option = request.options.find(o => o.label === response.answer || o.value === response.answer);
    if (!option && !request.allowCustom) throw new Error('Answer does not match a T3 option');
    await this.mcp.call('t3_pending_request_respond', { threadId: this.thread, requestId: request.requestId, answers: { [request.questionId]: option?.value ?? option?.label ?? response.answer } });
    this.requests.delete(id);
  }
  async send(message: string, mode: 'auto' | 'steer' | 'restart' = 'auto'): Promise<void> {
    const result = await this.mcp.call('t3_thread_send', { threadId: this.thread, message, mode, clientRequestId: randomUUID() });
    if (typeof result.runId !== 'string') throw new Error('T3 send missing runId');
    this.run = result.runId; this.terminal = false;
  }
  async steer(message: string): Promise<void> { await this.send(message); }
  async cancel(): Promise<void> { this.stopped = true; if (this.thread && !this.terminal) await this.mcp.call('t3_thread_interrupt', { threadId: this.thread }); }
  async close(): Promise<void> { await this.mcp.close(); }
}

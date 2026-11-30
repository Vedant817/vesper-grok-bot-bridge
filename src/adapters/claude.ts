import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { AsyncQueue, type Wire, type RpcMessage } from '../rpc.js';
import { PendingRequestResolvedError, type Worker, type WorkerEvent } from '../contracts.js';
import { scopedPath } from './scoped-path.js';
import { Redactor } from '../safety.js';
import { clip } from '../text.js';

const brief = (value: unknown, max: number) => value === undefined ? undefined : clip(typeof value === 'string' ? value : JSON.stringify(value), max);

/** Native Claude Code bidirectional stream-json control protocol (Agent SDK). */
export class ClaudeWorker implements Worker {
  private wire?: Wire;
  private queue = new AsyncQueue<WorkerEvent>();
  private pending = new Map<string, any>();
  private resolved = new Set<string>();
  private toolNames = new Map<string, string>();
  private session?: string;
  private active = false;
  private cancelling = false;
  private closed = false;
  private cwd = '';
  constructor(private readonly connect: (cwd: string) => Promise<Wire>, private readonly resumeId?: string, private readonly redactor = new Redactor()) {}
  get nativeSessionId(): string | undefined { return this.session; }
  private send(frame: unknown): void { if (!this.wire || this.closed) throw new Error('Claude connection closed'); this.wire.send(frame as RpcMessage); }
  async start(cwd: string, task: string): Promise<void> {
    this.cwd = cwd;
    const wire = await this.connect(cwd);
    if (this.closed) { wire.close(); throw new Error('Claude closed while connecting'); }
    this.wire = wire;
    const requestId = randomUUID();
    await new Promise<void>((accept, reject) => {
      const timer = setTimeout(() => reject(new Error('Claude initialization timeout')), 30000);
      const fail = (error: Error) => { clearTimeout(timer); reject(error); this.disconnect(error); };
      wire.onClose = fail;
      wire.onMessage = (raw) => {
        const m = raw as any;
        if (m.type === 'control_response' && m.response?.request_id === requestId) {
          clearTimeout(timer);
          if (m.response.subtype === 'error') reject(new Error('Claude initialization rejected'));
          else { wire.onClose = error => this.disconnect(error); accept(); }
        } else this.receive(m);
      };
      this.send({ type: 'control_request', request_id: requestId, request: { subtype: 'initialize', hooks: {} } });
    });
    await this.steer(task);
  }
  private receive(m: any): void {
    if (this.closed) return;
    if (m.type === 'control_cancel_request') { if (typeof m.request_id === 'string') this.resolvePending(m.request_id); return; }
    if (m.type === 'system' && m.subtype === 'init') {
      if (typeof m.session_id !== 'string' || (this.resumeId && (m.session_id !== this.resumeId || typeof m.cwd !== 'string' || resolve(m.cwd) !== resolve(this.cwd)))) {
        this.queue.push({ type: 'failed', error: 'Claude session identity or directory mismatch' }); this.wire?.close(); return;
      }
      this.session = m.session_id;
    }
    if (m.type === 'control_request') {
      if (typeof m.request_id !== 'string') return;
      if (this.pending.has(m.request_id)) { this.queue.close(new Error('Duplicate Claude request ID')); this.wire?.close(); return; }
      if (!this.active || this.cancelling || m.request?.subtype !== 'can_use_tool' || this.pending.size >= 100) { this.reply(m.request_id, { behavior: 'deny', message: 'Unsupported control request' }); return; }
      const r = m.request;
      if (r.tool_name === 'AskUserQuestion') {
        const q = r.input?.questions;
        if (!Array.isArray(q) || q.length !== 1 || typeof q[0].question !== 'string' || q[0].multiSelect) { this.reply(m.request_id, { behavior: 'deny', message: 'Only single questions supported' }); return; }
        this.resolved.delete(m.request_id); this.pending.set(m.request_id, r);
        this.queue.push({ type: 'question', id: m.request_id, question: q[0].question, options: q[0].options?.map((o: any) => o.label) });
      } else {
        this.resolved.delete(m.request_id); this.pending.set(m.request_id, r);
        const fileTool = ['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(r.tool_name);
        const scoped = fileTool ? scopedPath(this.cwd, r.input?.file_path ?? r.input?.notebook_path) : r.tool_name === 'Bash' && typeof r.input?.command === 'string';
        this.queue.push({ type: 'permission', id: m.request_id, request: { ...(scoped ? { cwd: this.cwd } : {}), command: r.tool_name === 'Bash' ? r.input?.command : undefined, description: JSON.stringify({ tool: r.tool_name, input: r.input, scopeEvidence: scoped ? 'Bound to worktree' : 'Missing or outside-worktree file path' }) } });
      }
    }
    if (m.type === 'assistant' && !m.parent_tool_use_id) for (const raw of m.message?.content ?? []) {
      const c = ['tool_use', 'tool_result'].includes(raw.type) ? JSON.parse(this.redactor.json(raw)) : raw;
      if (c.type === 'text' && typeof c.text === 'string') this.queue.push({ type: 'output', text: c.text });
      if (c.type === 'tool_use' && typeof c.id === 'string' && typeof c.name === 'string') {
        if (this.toolNames.size >= 200) this.toolNames.delete(this.toolNames.keys().next().value!);
        this.toolNames.set(c.id, c.name.slice(0, 200));
        this.queue.push({ type: 'tool_call', id: c.id, name: c.name.slice(0, 200), kind: 'tool', status: 'in_progress', ...(brief(c.input, 2000) ? { args: brief(c.input, 2000) } : {}) });
      }
    }
    if (m.type === 'user') for (const raw of m.message?.content ?? []) {
      const c = ['tool_use', 'tool_result'].includes(raw.type) ? JSON.parse(this.redactor.json(raw)) : raw;
      if (c.type === 'tool_result' && typeof c.tool_use_id === 'string') this.queue.push({ type: 'tool_call', id: c.tool_use_id, name: (typeof c.name === 'string' ? c.name : this.toolNames.get(c.tool_use_id) ?? 'tool').slice(0, 200), kind: 'tool', status: c.is_error ? 'failed' : 'completed', ...(brief(c.content, 4000) ? { result: brief(c.content, 4000) } : {}) });
    }
    if (m.type === 'result' && this.active) {
      this.active = false;
      if (m.usage && typeof m.usage === 'object') {
        const usage: any = { type: 'usage' };
        if (Number.isFinite(m.usage.input_tokens)) usage.inputTokens = m.usage.input_tokens;
        if (Number.isFinite(m.usage.output_tokens)) usage.outputTokens = m.usage.output_tokens;
        if (Number.isFinite(m.total_cost_usd)) usage.cost = { amount: m.total_cost_usd, currency: 'USD' };
        if (usage.inputTokens !== undefined || usage.outputTokens !== undefined || usage.cost) this.queue.push(usage);
      }
      for (const id of this.pending.keys()) this.resolvePending(id);
      const errors = Array.isArray(m.errors) ? m.errors.filter((e: unknown): e is string => typeof e === 'string' && !!e.trim()) : [];
      const detail = errors.length ? errors.join('; ') : typeof m.result === 'string' && m.result.trim() ? m.result : typeof m.subtype === 'string' && m.subtype !== 'success' ? m.subtype : typeof m.api_error_status === 'number' ? `API error (HTTP ${m.api_error_status})` : 'unknown error';
      this.queue.push(m.is_error || m.subtype !== 'success' ? { type: 'failed', error: new Redactor().redact(`Claude turn failed: ${detail}`).slice(0, 16000) } : { type: 'completed', summary: typeof m.result === 'string' ? m.result : 'Claude turn completed' });
    }
  }
  private disconnect(error: Error): void { this.closed = true; this.active = false; this.pending.clear(); this.queue.close(error); }
  private rememberResolved(id: string): void {
    this.resolved.add(id);
    if (this.resolved.size > 1000) this.resolved.delete(this.resolved.values().next().value!);
  }
  private resolvePending(id: string): void { if (this.pending.delete(id)) { this.rememberResolved(id); this.queue.push({ type: 'pendingResolved', id }); } }
  private reply(id: string, response: unknown): void { this.send({ type: 'control_response', response: { subtype: 'success', request_id: id, response } }); }
  async respond(id: string, response: { allow: boolean; answer?: string }): Promise<void> {
    const r = this.pending.get(id);
    if (!r) {
      if (this.resolved.has(id)) throw new PendingRequestResolvedError(id);
      throw new Error('Unknown or already answered request');
    }
    if (response.answer !== undefined && typeof response.answer !== 'string') throw new Error('Invalid question answer');
    this.pending.delete(id); this.rememberResolved(id);
    if (r.tool_name === 'AskUserQuestion' && response.answer !== undefined) this.reply(id, { behavior: 'allow', updatedInput: { ...r.input, answers: { [r.input.questions[0].question]: response.answer } } });
    else this.reply(id, response.allow ? { behavior: 'allow', updatedInput: r.input } : { behavior: 'deny', message: 'Supervisor denied request' });
  }
  async steer(text: string): Promise<void> {
    if (this.active) throw new Error('Claude turn already active');
    this.active = true;
    this.cancelling = false;
    this.send({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: this.session ?? this.resumeId ?? '' });
  }
  async cancel(): Promise<void> {
    if (this.active && !this.cancelling) {
      this.cancelling = true;
      for (const id of this.pending.keys()) this.resolvePending(id);
      this.send({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } });
    }
  }
  next(signal: AbortSignal): Promise<WorkerEvent> { return this.queue.next(signal); }
  async close(): Promise<void> { this.closed = true; this.wire?.close(); this.pending.clear(); this.queue.close(); }
}

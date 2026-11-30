import { randomUUID } from 'node:crypto';
import { RpcWorker } from './rpc-worker.js';
import type { RpcMessage, Wire } from '../rpc.js';
import type { ToolCallEvent, WorkerEvent } from '../contracts.js';
import { scopedPath } from './scoped-path.js';
import { Redactor } from '../safety.js';
import { clip } from '../text.js';

const toolStatus = (value: unknown) => ['pending', 'in_progress', 'paused', 'completed', 'failed', 'cancelled'].includes(String(value)) ? String(value) as 'pending' | 'in_progress' | 'paused' | 'completed' | 'failed' | 'cancelled' : 'in_progress';
const summary = (value: unknown, max: number) => value === undefined ? undefined : clip(typeof value === 'string' ? value : JSON.stringify(value), max);

/** ACP v1: session/prompt is the turn; session/turn is not a standard method. */
export class AcpWorker extends RpcWorker {
  private session?: string;
  private active = false;
  private cancelling = false;
  private cancelTimer?: NodeJS.Timeout;
  private toolNames = new Map<string, string>();
  private protocolVersion: 1 | 2 = 1;
  private foregroundStarted = false;
  private resuming = false;
  private resumeState?: string;
  private resumeHadPermission = false;
  private messages = new Map<string, string>();
  private messageChars = 0;
  private tools = new Map<string, ToolCallEvent>();
  constructor(connect: (cwd: string) => Promise<Wire>, private readonly options: { model?: string; resumeId?: string; authMethodId?: string; version?: 1 | 2; redactor?: Redactor } = {}) {
    super(connect, true, options.redactor);
    this.lifetime.signal.addEventListener('abort', () => clearTimeout(this.cancelTimer), { once: true });
  }
  get nativeSessionId(): string | undefined { return this.session; }
  async start(cwd: string, task: string): Promise<void> {
    const rpc = await this.open(cwd);
    const requested = this.options.version ?? 1;
    const init = await rpc.request('initialize', requested === 2
      ? { protocolVersion: 2, info: { name: 'grok-supervisor', version: '0.1.0' }, capabilities: {} }
      : { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'grok-supervisor', version: '0.1.0' } });
    if (init.protocolVersion !== 1 && init.protocolVersion !== 2) throw new Error('Unsupported ACP protocol version');
    if (requested === 2 && init.protocolVersion !== 2) throw new Error('ACP v2 requested but agent negotiated v1');
    if (init.protocolVersion !== requested) throw new Error('Unsupported ACP protocol version for the requested adapter');
    this.protocolVersion = init.protocolVersion;
    // The owner selects a provider-advertised native authentication method.
    // Discovery never signs in, and failure must not launch another session.
    if (this.options.authMethodId) {
      const method = Array.isArray(init.authMethods) ? init.authMethods.find((candidate: any) => (candidate?.methodId ?? candidate?.id) === this.options.authMethodId) : undefined;
      if (!method) throw new Error('Configured ACP authentication method is not advertised');
      await rpc.request(this.protocolVersion === 2 ? 'auth/login' : 'authenticate', { methodId: this.options.authMethodId });
    }
    if (this.options.resumeId && this.protocolVersion === 1 && init.agentCapabilities?.loadSession !== true) throw new Error('ACP agent does not support session loading');
    if (this.options.resumeId && this.protocolVersion === 2 && !init.capabilities?.session) throw new Error('ACP agent does not advertise resumable sessions');
    // v2 synchronizes state (and can reestablish requests) before the resume response.
    // Capture that snapshot before deciding whether a new instruction is safe.
    this.resuming = this.protocolVersion === 2 && !!this.options.resumeId;
    if (this.resuming) this.session = this.options.resumeId;
    let session: any;
    try {
      session = await rpc.request(this.options.resumeId ? (this.protocolVersion === 2 ? 'session/resume' : 'session/load') : 'session/new', { ...(this.options.resumeId ? { sessionId: this.options.resumeId } : {}), cwd, mcpServers: [] });
    } finally { this.resuming = false; }
    if (!this.options.resumeId && typeof session.sessionId !== 'string') throw new Error('ACP missing sessionId');
    if (this.options.resumeId && session.sessionId && session.sessionId !== this.options.resumeId) throw new Error('ACP resumed a different session');
    this.session = this.options.resumeId ?? session.sessionId;
    if (this.protocolVersion === 2 && this.options.resumeId && (this.resumeState !== 'idle' || this.resumeHadPermission)) throw new Error('ACP v2 resume requires confirmed idle state without unresolved native input');
    if (this.options.model) {
      if (session.models?.availableModels?.some((m: any) => m.modelId === this.options.model)) {
        await rpc.request('session/set_model', { sessionId: this.session, modelId: this.options.model });
      } else {
        const config = session.configOptions?.find((option: any) => option.category === 'model' || option.id === 'model' || option.configId === 'model');
        const values = config?.options?.flatMap((option: any) => option.options ?? [option]);
        const configId = config?.configId ?? config?.id;
        if (!config || !configId || !values?.some((option: any) => option.value === this.options.model)) throw new Error('ACP requested model is unavailable');
        await rpc.request('session/set_config_option', { sessionId: this.session, configId, value: this.options.model });
      }
    }
    this.prompt(task);
  }
  private prompt(text: string): void {
    if (this.lifetime.signal.aborted || !this.rpc) throw new Error('ACP connection closed');
    if (this.active) throw new Error('ACP turn already active');
    this.active = true;
    this.foregroundStarted = false;
    this.messages.clear(); this.messageChars = 0;
    const params: any = { sessionId: this.session, prompt: [{ type: 'text', text }] };
    if (this.protocolVersion === 2) params.idempotencyKey = randomUUID();
    void this.rpc!.request('session/prompt', params, { timeoutMs: null, signal: this.lifetime.signal }).then(result => {
      if (this.protocolVersion === 2) {
        if (!result || typeof result.messageId !== 'string') throw new Error('Invalid ACP v2 prompt result');
        // v2 acceptance is insertion, not turn completion. Completion arrives as state_update.
        // Silence cannot release uncertain native work for another prompt; callers can cancel.
        return;
      }
      this.finishTurn();
      if (!result || typeof result.stopReason !== 'string') throw new Error('Invalid ACP prompt result');
      if (result.stopReason === 'end_turn') this.queue.push({ type: 'completed', summary: 'ACP end_turn' });
      else this.queue.push({ type: 'failed', error: new Redactor().redact(`ACP stop reason: ${result.stopReason}`) });
    }).catch(error => { this.finishTurn(); this.queue.push({ type: 'failed', error: new Redactor().redact(String(error)) }); });
  }
  private finishTurn(): void { this.active = false; this.foregroundStarted = false; this.cancelling = false; clearTimeout(this.cancelTimer); this.cancelTimer = undefined; this.tools.clear(); this.resolveAllPending(); }
  protected request(message: RpcMessage): WorkerEvent | undefined | null {
    const p = message.params as any;
    if (message.method === 'elicitation/create') { this.rpc!.respond(message.id!, { action: 'decline' }); return null; }
    if ((!this.active || this.cancelling) && p?.sessionId === this.session && message.method === '_supervisor/ask_question') { this.rpc!.reject(message.id!, 'Turn inactive or cancelled'); return null; }
    if (message.method === '_supervisor/ask_question' && p?.sessionId === this.session && typeof p.question === 'string') return { type: 'question', id: String(message.id), question: p.question, options: p.options };
    if (message.method === 'session/request_permission' && p?.sessionId === this.session) {
      if (this.resuming) {
        this.resumeHadPermission = true;
        this.rpc!.respond(message.id!, { outcome: { outcome: 'cancelled' } });
        return null;
      }
      if (!this.active || this.cancelling) { this.rpc!.respond(message.id!, { outcome: { outcome: 'cancelled' } }); return null; }
      const subject = p.subject;
      const call = p.toolCall ?? (subject?.type === 'tool_call' ? subject.toolCall : undefined), locations = call?.locations;
      const fileMutation = ['edit', 'delete', 'move'].includes(call?.kind);
      const commandSubject = subject?.type === 'command';
      // A display title never replaces structured evidence used by the hard deny policy.
      // Reference-only v2 subjects and unknown subjects have no proven scope.
      const callEvidence = !!call && (this.protocolVersion === 1 || typeof call.kind === 'string' || Array.isArray(locations));
      const scoped = commandSubject
        ? typeof subject.command === 'string' && scopedPath(this.cwd, subject.cwd)
        : callEvidence && (!fileMutation || Array.isArray(locations) && locations.length > 0) && (!Array.isArray(locations) || locations.every((l: any) => scopedPath(this.cwd, l.path)));
      const description = JSON.stringify({ title: p.title, description: p.description, toolCall: call, subject });
      return { type: 'permission', id: String(message.id), request: { ...(scoped ? { cwd: commandSubject ? subject.cwd : this.cwd } : {}), command: commandSubject ? subject.command : typeof call?.rawInput?.command === 'string' ? call.rawInput.command : undefined, description } };
    }
    // Extensions must be handled explicitly by their producer, never as ACP standard.
    return undefined;
  }
  protected notification(message: RpcMessage): void {
    const p = message.params as any;
    if (message.method !== 'session/update' || p?.sessionId !== this.session) return;
    const rawUpdate = p.update;
    const update = rawUpdate && ['tool_call', 'tool_call_update', 'plan', 'plan_update', 'notice', 'available_commands_update', 'current_mode_update'].includes(rawUpdate.sessionUpdate) ? this.metadata(rawUpdate) : rawUpdate;
    if (!update) return;
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        if (update.content?.type === 'text' && typeof update.content.text === 'string') {
          if (this.protocolVersion === 2) this.message(update.messageId, update.content.text, true);
          else this.queue.push({ type: 'output', text: update.content.text });
        }
        return;
      case 'agent_message': {
        if (update.content === undefined) return;
        const text = Array.isArray(update.content) ? update.content.filter((block: any) => block?.type === 'text' && typeof block.text === 'string').map((block: any) => block.text).join('') : '';
        if (this.protocolVersion === 2) this.message(update.messageId, text, false);
        else if (text) this.queue.push({ type: 'output', text });
        return;
      }
      case 'state_update': {
        if (this.protocolVersion !== 2) return;
        if (this.resuming) { this.resumeState = update.state; return; }
        if (!this.active) return;
        if (update.state === 'running' || update.state === 'requires_action') { this.foregroundStarted = true; return; }
        // An initial idle snapshot does not report completed work, even if a prompt is pending.
        if (update.state !== 'idle' || !this.foregroundStarted) return;
        const wasCancelling = this.cancelling;
        // Worker output is append-only. Delay v2 text until foreground completion so
        // whole-message replacements cannot duplicate or preserve superseded drafts.
        // Redact assembled text so configured secrets split across chunks remain detectable.
        for (const text of this.messages.values()) if (text) this.queue.push({ type: 'output', text: this.redactor.redact(text) });
        this.messages.clear(); this.messageChars = 0;
        this.finishTurn();
        if (update.stopReason === 'end_turn' || update.stopReason === undefined) this.queue.push({ type: 'completed', summary: 'ACP idle' });
        else if (update.stopReason === 'cancelled' && wasCancelling) return;
        else {
          const detail = update.error?.message ?? update.stopReason;
          this.queue.push({ type: 'failed', error: new Redactor().redact(`ACP stop reason: ${String(detail)}`) });
        }
        return;
      }
      case 'tool_call':
      case 'tool_call_update': {
        const id = typeof update.toolCallId === 'string' ? update.toolCallId : typeof update.toolCall?.id === 'string' ? update.toolCall.id : '';
        if (!id) return;
        if (this.protocolVersion === 2) { this.tool(update, id); return; }
        const observed = typeof update.title === 'string' ? update.title : typeof update.toolCall?.title === 'string' ? update.toolCall.title : typeof update.toolName === 'string' ? update.toolName : undefined;
        if (observed) { if (this.toolNames.size >= 200) this.toolNames.delete(this.toolNames.keys().next().value!); this.toolNames.set(id, observed.slice(0, 200)); }
        const name = observed ?? this.toolNames.get(id) ?? 'tool';
        const kind = update.kind ?? update.toolCall?.kind;
        const args = summary(update.rawInput ?? update.toolCall?.rawInput, 2000);
        const result = summary(update.rawOutput ?? update.toolCall?.rawOutput ?? update.content, 4000);
        const locations = Array.isArray(update.locations) ? update.locations.slice(0, 50).filter((location: any) => typeof location?.path === 'string').map((location: any) => ({ path: location.path, ...(Number.isFinite(location.line) ? { line: location.line } : {}) })) : undefined;
        this.queue.push({ type: 'tool_call', id, name: String(name).slice(0, 200), ...(typeof kind === 'string' ? { kind: kind.slice(0, 80) } : {}), status: toolStatus(update.status), ...(args ? { args } : {}), ...(result ? { result } : {}), ...(locations?.length ? { locations } : {}) });
        return;
      }
      case 'plan': {
        const entries = Array.isArray(update.entries) ? update.entries.slice(0, 50).map((entry: any) => ({ content: String(entry?.content ?? '').slice(0, 1000), ...(typeof entry?.status === 'string' ? { status: entry.status.slice(0, 40) } : {}), ...(typeof entry?.priority === 'string' ? { priority: entry.priority.slice(0, 40) } : {}) })).filter((entry: any) => entry.content) : [];
        if (entries.length) this.queue.push({ type: 'plan', entries });
        return;
      }
      case 'plan_update': {
        const source = update.plan?.type === 'items' ? update.plan.entries : update.plan?.entries;
        const entries = Array.isArray(source) ? source.slice(0, 50).map((entry: any) => ({ content: String(entry?.content ?? '').slice(0, 1000), ...(typeof entry?.status === 'string' ? { status: entry.status.slice(0, 40) } : {}), ...(typeof entry?.priority === 'string' ? { priority: entry.priority.slice(0, 40) } : {}) })).filter((entry: any) => entry.content) : [];
        if (entries.length) this.queue.push({ type: 'plan', entries });
        return;
      }
      case 'usage_update': {
        const event: any = { type: 'usage' };
        if (Number.isFinite(update.used)) event.contextUsed = update.used;
        if (Number.isFinite(update.size)) event.contextSize = update.size;
        if (update.cost && Number.isFinite(update.cost.amount) && typeof update.cost.currency === 'string') event.cost = { amount: update.cost.amount, currency: update.cost.currency };
        if (event.contextUsed !== undefined || event.contextSize !== undefined || event.cost) this.queue.push(event);
        return;
      }
      case 'notice':
        if (typeof update.title === 'string') this.queue.push({ type: 'notice', severity: ['info', 'warning', 'error'].includes(update.severity) ? update.severity : 'info', title: update.title.slice(0, 200), ...(typeof update.description === 'string' ? { description: update.description.slice(0, 1000) } : {}) });
        return;
      case 'available_commands_update': {
        const commands = Array.isArray(update.availableCommands) ? update.availableCommands.slice(0, 100).filter((command: any) => typeof command?.name === 'string').map((command: any) => ({ name: command.name.slice(0, 100), ...(typeof command.description === 'string' ? { description: command.description.slice(0, 240) } : {}) })) : [];
        if (commands.length) this.queue.push({ type: 'commands', commands });
        return;
      }
      case 'current_mode_update':
        if (typeof update.currentModeId === 'string') this.queue.push({ type: 'mode', currentModeId: update.currentModeId.slice(0, 100) });
        return;
      default:
        return;
    }
  }
  private failOutput(message: string): void {
    this.messages.clear(); this.messageChars = 0;
    this.finishTurn();
    this.queue.push({ type: 'failed', error: message });
  }
  private message(id: unknown, text: string, append: boolean): void {
    if (this.resuming) return; // History replay is not requested by this adapter.
    if (!this.active) { this.failOutput('ACP v2 message update outside active foreground work is unsupported'); return; }
    if (typeof id !== 'string' || !id) { this.failOutput('ACP v2 messageId is required'); return; }
    const previous = this.messages.get(id) ?? '';
    const next = append ? previous + text : text;
    const total = this.messageChars - previous.length + next.length;
    if ((!this.messages.has(id) && this.messages.size >= 200) || total > 65536) { this.failOutput('ACP v2 output limit exceeded'); return; }
    this.messages.set(id, next); this.messageChars = total;
  }
  private tool(update: any, id: string): void {
    if (!this.tools.has(id) && this.tools.size >= 200) {
      for (const [existingId, existing] of this.tools) {
        if (['completed', 'failed', 'cancelled'].includes(existing.status)) { this.tools.delete(existingId); break; }
      }
      if (this.tools.size >= 200) { this.failOutput('ACP v2 tool-call limit exceeded'); return; }
    }
    const event: ToolCallEvent = { ...(this.tools.get(id) ?? { type: 'tool_call', id, name: 'tool', kind: 'other', status: 'pending' }) };
    if (update.title !== undefined || update.name !== undefined) event.name = String(update.title ?? update.name ?? 'tool').slice(0, 200);
    if (update.kind !== undefined) event.kind = typeof update.kind === 'string' ? update.kind.slice(0, 80) : 'other';
    if (update.status !== undefined) event.status = update.status === null ? 'pending' : toolStatus(update.status);
    if (update.rawInput !== undefined) event.args = update.rawInput === null ? undefined : summary(update.rawInput, 2000);
    if (update.rawOutput !== undefined) event.result = update.rawOutput === null ? undefined : summary(update.rawOutput, 4000);
    else if (update.content !== undefined) event.result = update.content === null ? undefined : summary(update.content, 4000);
    if (update.locations !== undefined) event.locations = Array.isArray(update.locations) ? update.locations.slice(0, 50).filter((location: any) => typeof location?.path === 'string').map((location: any) => ({ path: location.path, ...(Number.isFinite(location.line) ? { line: location.line } : {}) })) : undefined;
    this.tools.set(id, event);
    this.queue.push({ ...event });
  }
  async respond(id: string, response: { allow: boolean; answer?: string }): Promise<void> {
    const message = this.take(id, () => {
      if (response.answer !== undefined && typeof response.answer !== 'string') throw new Error('Invalid question answer');
    }), p = message.params as any;
    if (message.method === '_supervisor/ask_question') { this.rpc!.respond(message.id!, { answer: response.answer ?? 'Unable to resolve safely' }); return; }
    const option = p.options?.find((o: any) => o.kind === (response.allow ? 'allow_once' : 'reject_once'));
    this.rpc!.respond(message.id!, option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : { outcome: { outcome: 'cancelled' } });
  }
  async steer(message: string): Promise<void> { this.prompt(message); }
  async cancel(): Promise<void> {
    if (!this.session || !this.active || this.cancelling) return;
    this.cancelling = true;
    // Give the provider time to confirm cancellation; never allow a new prompt to replay an unsettled turn.
    this.cancelTimer = setTimeout(() => this.rpc?.close(), 30000);
    this.cancelTimer.unref();
    this.rpc!.notify('session/cancel', { sessionId: this.session });
    for (const [id, message] of this.pending) {
      if (message.method === 'session/request_permission') this.rpc!.respond(message.id!, { outcome: { outcome: 'cancelled' } });
      else this.rpc!.reject(message.id!, 'Turn cancelled');
      this.resolvePending(id);
    }
  }
}

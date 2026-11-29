import { randomUUID } from 'node:crypto';
import { RpcWorker } from './rpc-worker.js';
import type { RpcMessage, Wire } from '../rpc.js';
import type { WorkerEvent } from '../contracts.js';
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
  constructor(connect: (cwd: string) => Promise<Wire>, private readonly options: { model?: string; resumeId?: string; authMethodId?: string; version?: 1 | 2 } = {}) {
    super(connect);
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
    const session = await rpc.request(this.options.resumeId ? (this.protocolVersion === 2 ? 'session/resume' : 'session/load') : 'session/new', { ...(this.options.resumeId ? { sessionId: this.options.resumeId } : {}), cwd, mcpServers: [] });
    if (!this.options.resumeId && typeof session.sessionId !== 'string') throw new Error('ACP missing sessionId');
    if (this.options.resumeId && session.sessionId && session.sessionId !== this.options.resumeId) throw new Error('ACP resumed a different session');
    this.session = this.options.resumeId ?? session.sessionId;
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
    const params: any = { sessionId: this.session, prompt: [{ type: 'text', text }] };
    if (this.protocolVersion === 2) params.idempotencyKey = randomUUID();
    void this.rpc!.request('session/prompt', params, { timeoutMs: null, signal: this.lifetime.signal }).then(result => {
      if (this.protocolVersion === 2) {
        if (!result || typeof result.messageId !== 'string') throw new Error('Invalid ACP v2 prompt result');
        // v2 acceptance is insertion, not turn completion. Completion arrives as state_update.
        return;
      }
      this.finishTurn();
      if (!result || typeof result.stopReason !== 'string') throw new Error('Invalid ACP prompt result');
      if (result.stopReason === 'end_turn') this.queue.push({ type: 'completed', summary: 'ACP end_turn' });
      else this.queue.push({ type: 'failed', error: new Redactor().redact(`ACP stop reason: ${result.stopReason}`) });
    }).catch(error => { this.finishTurn(); this.queue.push({ type: 'failed', error: new Redactor().redact(String(error)) }); });
  }
  private finishTurn(): void { this.active = false; this.cancelling = false; clearTimeout(this.cancelTimer); this.cancelTimer = undefined; this.resolveAllPending(); }
  protected request(message: RpcMessage): WorkerEvent | undefined | null {
    const p = message.params as any;
    if (message.method === 'elicitation/create') { this.rpc!.respond(message.id!, { action: 'decline' }); return null; }
    if ((!this.active || this.cancelling) && p?.sessionId === this.session && message.method === '_supervisor/ask_question') { this.rpc!.reject(message.id!, 'Turn inactive or cancelled'); return null; }
    if (message.method === '_supervisor/ask_question' && p?.sessionId === this.session && typeof p.question === 'string') return { type: 'question', id: String(message.id), question: p.question, options: p.options };
    if (message.method === 'session/request_permission' && p?.sessionId === this.session) {
      if (!this.active || this.cancelling) { this.rpc!.respond(message.id!, { outcome: { outcome: 'cancelled' } }); return null; }
      const call = p.toolCall ?? p.subject?.toolCall, locations = call?.locations;
      const fileMutation = ['edit', 'delete', 'move'].includes(call?.kind);
      const scoped = (!fileMutation || Array.isArray(locations) && locations.length > 0) && (!Array.isArray(locations) || locations.every((l: any) => scopedPath(this.cwd, l.path)));
      const description = typeof p.title === 'string' ? p.title : typeof p.description === 'string' ? p.description : JSON.stringify(call);
      return { type: 'permission', id: String(message.id), request: { ...(scoped ? { cwd: this.cwd } : {}), command: typeof call?.rawInput?.command === 'string' ? call.rawInput.command : undefined, description } };
    }
    // Extensions must be handled explicitly by their producer, never as ACP standard.
    return undefined;
  }
  protected notification(message: RpcMessage): void {
    const p = message.params as any;
    if (message.method !== 'session/update' || p?.sessionId !== this.session) return;
    const update = p.update;
    if (!update) return;
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        if (update.content?.type === 'text' && typeof update.content.text === 'string') this.queue.push({ type: 'output', text: update.content.text });
        return;
      case 'agent_message': {
        const text = Array.isArray(update.content) ? update.content.filter((block: any) => block?.type === 'text' && typeof block.text === 'string').map((block: any) => block.text).join('') : '';
        if (text) this.queue.push({ type: 'output', text });
        return;
      }
      case 'state_update': {
        if (update.state !== 'idle' || !this.active) return;
        const wasCancelling = this.cancelling;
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

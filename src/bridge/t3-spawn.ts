import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { ToolCaller } from '../adapters/mcp.js';
import { t3Thread } from '../adapters/mcp.js';
import { connectT3Bridge, type T3BridgeConfig } from './t3-provider.js';
import { clip, PAYLOAD_LIMITS } from '../payload.js';
import { Redactor } from '../safety.js';

export const t3SpawnInputSchema = z.object({
  projectId: z.string().trim().min(1).max(PAYLOAD_LIMITS.identifierChars),
  provider: z.string().trim().min(1).max(PAYLOAD_LIMITS.identifierChars),
  model: z.string().trim().min(1).max(PAYLOAD_LIMITS.modelChars),
  task: z.string().trim().min(1).max(PAYLOAD_LIMITS.taskChars),
  requestId: z.string().trim().min(1).max(PAYLOAD_LIMITS.requestIdChars),
  title: z.string().trim().min(1).max(PAYLOAD_LIMITS.titleChars).optional(),
  runtimeMode: z.enum(['approval-required', 'auto-accept-edits', 'auto', 'full-access']).default('approval-required'),
  worktreeBase: z.string().trim().min(1).max(PAYLOAD_LIMITS.titleChars).refine(value => !/[\s\x00-\x1f]/.test(value) && !value.startsWith('-') && !value.includes('..'), 'Invalid worktree base ref').optional(),
}).strict();
export type T3SpawnInput = z.infer<typeof t3SpawnInputSchema>;

interface StoredReceipt {
  requestId: string;
  fingerprint: string;
  receiptId: string;
  state: 'prepared' | 'complete' | 'rejected';
  projectId: string;
  provider: string;
  model: string;
  threadId?: string;
  runId?: string;
  status?: string;
  at: string;
}

const receipt = z.object({
  requestId: z.string().max(PAYLOAD_LIMITS.requestIdChars),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  receiptId: z.string().regex(/^[a-f0-9]{16}$/),
  state: z.enum(['prepared', 'complete', 'rejected']),
  projectId: z.string().max(PAYLOAD_LIMITS.identifierChars),
  provider: z.string().max(PAYLOAD_LIMITS.identifierChars),
  model: z.string().max(PAYLOAD_LIMITS.modelChars),
  threadId: z.string().max(PAYLOAD_LIMITS.identifierChars).optional(),
  runId: z.string().max(PAYLOAD_LIMITS.identifierChars).optional(),
  status: z.string().max(100).optional(),
  at: z.string().max(40),
}).strict();
const store = z.object({
  version: z.literal(1),
  receipts: z.array(receipt).max(500),
}).strict();
type Store = z.infer<typeof store>;

export interface T3Project { id: string; title: string }
export interface T3ProjectList { projects: T3Project[]; total: number; truncated: boolean }
export interface T3SpawnResult {
  threadId: string;
  runId?: string;
  status: string;
  projectId: string;
  provider: string;
  model: string;
  receiptId: string;
  mutationState: 'submitted';
  replayed: boolean;
}

export type T3Connector = (config: T3BridgeConfig) => Promise<ToolCaller>;
const defaultConnector: T3Connector = (config) => connectT3Bridge(config);
const fail = (code: string, detail: string) => new Error(`${code}: ${detail}`);
const normalProvider = (value: string) => value.startsWith('t3:') ? value.slice(3) : value;

/** A launch has no idempotency key in T3. A prepared receipt is therefore never replayed. */
export class T3Spawner {
  private tail: Promise<unknown> = Promise.resolve();
  private draining = false;
  private constructor(
    private readonly config: T3BridgeConfig,
    private readonly file: string,
    private state: Store,
    private readonly connect: T3Connector,
    private readonly redactor: Redactor,
  ) {}

  static async create(config: T3BridgeConfig, stateDirectory: string, connect: T3Connector = defaultConnector, redactor = new Redactor()): Promise<T3Spawner> {
    await mkdir(stateDirectory, { recursive: true });
    const file = join(stateDirectory, 't3-spawns.json');
    let state: Store = { version: 1, receipts: [] };
    try {
      state = store.parse(JSON.parse(await readFile(file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Invalid T3 spawn receipt state; inspect it before spawning');
    }
    return new T3Spawner(config, file, state, connect, redactor);
  }

  private safe(value: unknown, max: number): string {
    return clip(this.redactor.redact(String(value ?? '')), max);
  }

  projects(limit: number = PAYLOAD_LIMITS.projectList): Promise<T3ProjectList> {
    return this.withConnection(connection => this.projectsOn(connection, limit));
  }

  spawn(input: T3SpawnInput): Promise<T3SpawnResult> {
    if (this.draining) {
      return Promise.reject(fail('T3_SPAWN_UNAVAILABLE', 'Bridge is shutting down'));
    }
    const operation = this.tail.then(() => this.spawnLocked(input));
    this.tail = operation.catch(() => {});
    return operation;
  }

  async close(): Promise<void> {
    this.draining = true;
    await this.tail;
  }

  private async withConnection<T>(work: (connection: ToolCaller) => Promise<T>): Promise<T> {
    const connection = await this.connect(this.config).catch(error => {
      throw fail('T3_SPAWN_UNAVAILABLE', `T3 connection unavailable (${this.safe(error instanceof Error ? error.message : error, 240)})`);
    });
    try {
      return await work(connection);
    } finally {
      await connection.close().catch(() => {});
    }
  }

  private async projectCatalog(connection: ToolCaller): Promise<T3Project[]> {
    let raw: any;
    try {
      raw = await connection.call('t3_project_list', {});
    } catch (error) {
      throw fail('T3_PROJECT_LIST_UNAVAILABLE', this.safe(error instanceof Error ? error.message : error, 300));
    }
    const values = Array.isArray(raw?.projects) ? raw.projects : Array.isArray(raw) ? raw : [];
    return values.map((project: any) => {
      const id = project?.id ?? project?.projectId;
      return typeof id === 'string' && id && id.length <= PAYLOAD_LIMITS.identifierChars
        ? { id, title: this.safe(project?.title ?? project?.name ?? id, PAYLOAD_LIMITS.projectTitleChars) }
        : undefined;
    }).filter((project: T3Project | undefined): project is T3Project => !!project);
  }

  private async projectsOn(connection: ToolCaller, limit: number): Promise<T3ProjectList> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new Error('Invalid project limit');
    const projects = await this.projectCatalog(connection);
    return { projects: projects.slice(0, limit), total: projects.length, truncated: projects.length > limit };
  }

  private async providerOn(connection: ToolCaller, provider: string, model: string): Promise<void> {
    let raw: any;
    try {
      raw = await connection.call('orchestrator_capabilities', {});
    } catch (error) {
      throw fail('T3_PROVIDER_CATALOG_UNAVAILABLE', this.safe(error instanceof Error ? error.message : error, 300));
    }
    const providers = Array.isArray(raw?.providers) ? raw.providers : [];
    const selected = providers.find((entry: any) =>
      (entry?.providerInstanceId ?? entry?.id) === provider,
    );
    if (!selected) throw fail('T3_PROVIDER_NOT_FOUND', `No T3 provider ${clip(provider, 120)} in the live catalog`);
    if (selected.canRunChildTask === false) throw fail('T3_PROVIDER_UNAVAILABLE', `T3 provider ${clip(provider, 120)} cannot run a child task`);
    const models = Array.isArray(selected.models)
      ? selected.models.map((value: any) => typeof value === 'string' ? value : value?.id).filter((value: unknown): value is string => typeof value === 'string')
      : [];
    if (models.length && !models.includes(model)) throw fail('T3_MODEL_NOT_FOUND', `T3 provider ${clip(provider, 120)} has no exact model ${clip(model, 120)}`);
  }

  private async spawnLocked(input: T3SpawnInput): Promise<T3SpawnResult> {
    const value = t3SpawnInputSchema.parse(input);
    const provider = normalProvider(value.provider);
    const fingerprint = createHash('sha256').update(JSON.stringify({
      ...value, provider, task: value.task,
    })).digest('hex');
    const previous = this.state.receipts.find(r => r.requestId === value.requestId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw fail('T3_SPAWN_REQUEST_CONFLICT', `requestId ${clip(value.requestId, 80)} is already bound to different input`);
      if (previous.state === 'complete' && previous.threadId) return this.result(previous, true);
      if (previous.state === 'rejected') throw fail('T3_SPAWN_REJECTED', `receipt ${previous.receiptId} was rejected; use a new requestId after inspecting T3`);
      throw fail('T3_SPAWN_UNCERTAIN', `receipt ${previous.receiptId} was prepared but not confirmed; inspect T3 threads before retrying. Do not replay this request.`);
    }

    return this.withConnection(async connection => {
      const projects = await this.projectCatalog(connection);
      if (!projects.some(project => project.id === value.projectId)) {
        throw fail('T3_PROJECT_NOT_FOUND', `No exact T3 project ${clip(value.projectId, 120)}`);
      }
      await this.providerOn(connection, provider, value.model);
      const now = new Date().toISOString();
      const record: StoredReceipt = {
        requestId: value.requestId,
        fingerprint,
        receiptId: createHash('sha256').update(`${value.requestId}\0${fingerprint}`).digest('hex').slice(0, 16),
        state: 'prepared',
        projectId: value.projectId,
        provider,
        model: value.model,
        at: now,
      };
      this.remember(record);
      await this.persist();

      let raw: unknown;
      try {
        raw = await connection.call('t3_thread_launch', {
          projectId: value.projectId,
          title: value.title ?? clip(`T3 spawn ${value.requestId}`, PAYLOAD_LIMITS.titleChars),
          message: value.task,
          modelSelection: { instanceId: provider, model: value.model },
          runtimeMode: value.runtimeMode,
          workspaceStrategy: value.worktreeBase
            ? { type: 'worktree', baseRef: value.worktreeBase }
            : { type: 'root' },
        });
      } catch (error) {
        throw fail('T3_SPAWN_UNCERTAIN', `receipt ${record.receiptId} may have reached T3; inspect threads before retrying. Do not replay this request. (${this.safe(error instanceof Error ? error.message : error, 300)})`);
      }

      let launched: z.infer<typeof t3Thread>;
      try {
        launched = t3Thread.parse(raw);
        z.object({ threadId: z.string().min(1).max(PAYLOAD_LIMITS.identifierChars), runId: z.string().max(PAYLOAD_LIMITS.identifierChars).nullable().optional(), status: z.string().max(100).nullable() }).parse(launched);
      } catch {
        throw fail('T3_SPAWN_UNCERTAIN', `receipt ${record.receiptId} returned an unreadable launch result; inspect T3 threads before retrying`);
      }
      if (launched.projectId !== value.projectId || !launched.modelSelection || launched.modelSelection.instanceId !== provider || launched.modelSelection.model !== value.model) {
        record.threadId = launched.threadId;
        record.status = 'selection-unconfirmed';
        this.replace(record);
        // Prepared receipt is already durable on disk; never let a diagnostic update skip cleanup.
        try { await this.persist(); } catch {}
        try {
          await connection.call('t3_thread_interrupt', { threadId: launched.threadId });
        } catch {
          throw fail('T3_SPAWN_UNCERTAIN', `receipt ${record.receiptId} returned an unconfirmed project/provider/model and interruption was not confirmed; inspect thread ${launched.threadId}. Do not replay this request.`);
        }
        record.state = 'rejected';
        record.threadId = launched.threadId;
        record.status = 'selection-mismatch';
        this.replace(record);
        await this.persist();
        throw fail('T3_SPAWN_SELECTION_MISMATCH', `T3 launched ${launched.threadId} without confirming the exact project/provider/model; an interrupt request succeeded. Inspect the thread before starting replacement work.`);
      }
      record.state = 'complete';
      record.threadId = launched.threadId;
      record.runId = launched.runId ?? undefined;
      record.status = launched.status ?? 'starting';
      this.replace(record);
      await this.persist();
      return this.result(record, false);
    });
  }

  private result(record: StoredReceipt, replayed: boolean): T3SpawnResult {
    return {
      threadId: record.threadId!,
      ...(record.runId ? { runId: record.runId } : {}),
      status: record.status ?? 'starting',
      projectId: record.projectId,
      provider: record.provider,
      model: record.model,
      receiptId: record.receiptId,
      mutationState: 'submitted',
      replayed,
    };
  }

  private remember(record: StoredReceipt) {
    if (this.state.receipts.length >= 500) {
      throw fail('T3_SPAWN_RECEIPT_CAPACITY', 'receipt store is full; retain request IDs and reconcile T3 before owner-managed archival');
    }
    this.state.receipts.push(record);
  }

  private replace(record: StoredReceipt) {
    const index = this.state.receipts.findIndex(item => item.requestId === record.requestId);
    if (index < 0) this.state.receipts.push(record);
    else this.state.receipts[index] = record;
  }

  private async persist() {
    const temporary = `${this.file}.part`;
    const handle = await open(temporary, 'w', 0o600);
    try {
      // Exact identities prevent replay after restart. Redacting them would corrupt
      // deduplication; this owner-local journal contains no task or credential fields.
      await handle.writeFile(JSON.stringify(this.state));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, this.file);
  }
}

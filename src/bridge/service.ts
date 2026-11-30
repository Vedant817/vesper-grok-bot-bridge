import { createHash, randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  mkdir,
  realpath,
} from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import {
  annotatePending,
  humanQuestionReason,
  observeSession,
} from "./monitoring.js";
import type { Worker, WorkerEvent } from "../contracts.js";
import {
  InstructionNotSubmittedError,
  PendingRequestResolvedError,
} from "../contracts.js";
import {
  classifyPermission,
  Redactor,
  RedactedRecords,
  within,
} from "../safety.js";
import { changes, createWorktree, git, verifyWorktree } from "../worktree.js";
import { verifier } from "../verification.js";
import {
  bridgeConfigSchema,
  type BridgeConfig,
} from "./config.js";
import type { Provider } from "./provider.js";
import type { Evidence, SessionSnapshot, StartSession, BridgeEvent } from "./types.js";
import { SessionStore } from "./session-store.js";
import {
  boundEvents,
  capArray,
  clip,
  compactEvent,
  compactPending,
  compactSession,
  compactSessionView,
  jsonBytes,
  PAYLOAD_LIMITS,
  type CatalogDetail,
  type ReadBudget,
  type ReadDetail,
} from "../payload.js";

interface Live {
  snapshot: SessionSnapshot;
  worker?: Worker;
  abort: AbortController;
  tail: Promise<unknown>;
  records: RedactedRecords;
  received: number;
  stopping?: Promise<boolean>;
}
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const bounded = (value: string, label: string, limit = 16000) => {
  if (!value.trim() || value.length > limit)
    throw new Error(`Invalid ${label}`);
};

type EventPage = {
  events: BridgeEvent[];
  earliestCursor: number;
  truncated: boolean;
  hasMore?: boolean;
  nextCursor?: number;
  payloadBytes?: number;
  clippedEvents?: number;
  pendingClipped?: boolean;
  pendingTruncated?: boolean;
};
type FullRead = SessionSnapshot & EventPage;
type SummaryRead = ReturnType<typeof compactSessionView> & EventPage;

/** Local owner chooses roots, executables, and verification. The MCP caller supplies decisions, never executable configuration. */
export class BridgeService {
  private readonly sessions = new Map<string, Live>();
  private startTail: Promise<unknown> = Promise.resolve();
  private closed = false;
  private mutationGuard?: () => void;
  private readonly dispatchContext = new AsyncLocalStorage<boolean>();
  private constructor(
    private config: ReturnType<typeof bridgeConfigSchema.parse>,
    private providers: Provider[],
    private redactor: Redactor,
    private readonly store: SessionStore,
  ) {}
  static async create(
    input: BridgeConfig,
    providers: Provider[],
    redactor = new Redactor(),
  ): Promise<BridgeService> {
    const config = bridgeConfigSchema.parse(input);
    if (
      !isAbsolute(config.stateDirectory) ||
      config.roots.some((r) => !isAbsolute(r.directory))
    )
      throw new Error("Owner configuration paths must be absolute");
    for (const root of config.roots) {
      root.directory = await realpath(root.directory);
      if (
        (await realpath(
          await git(root.directory, ["rev-parse", "--show-toplevel"]),
        )) !== root.directory
      )
        throw new Error("Enroll repository roots, not subdirectories");
    }
    await mkdir(config.stateDirectory, { recursive: true });
    config.stateDirectory = await realpath(config.stateDirectory);
    if (
      config.roots.some(
        (r) =>
          within(r.directory, config.stateDirectory) ||
          within(config.stateDirectory, r.directory),
      )
    )
      throw new Error(
        "State storage must be separate from enrolled repositories",
      );
    if (new Set(config.imports.map((i) => i.id)).size !== config.imports.length)
      throw new Error("Duplicate import IDs");
    for (const imported of config.imports) {
      if (!isAbsolute(imported.worktree))
        throw new Error("Imported worktree must be absolute");
      imported.worktree = await realpath(imported.worktree);
      await verifyWorktree(imported.worktree);
      const common = await realpath(
        await git(imported.worktree, [
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
        ]),
      );
      let root: (typeof config.roots)[number] | undefined;
      for (const candidate of config.roots)
        if (
          (await realpath(
            await git(candidate.directory, [
              "rev-parse",
              "--path-format=absolute",
              "--git-common-dir",
            ]),
          )) === common
        )
          root = candidate;
      if (!root)
        throw new Error(
          "Imported worktree must belong to an enrolled repository",
        );
      imported.directory = imported.directory
        ? await realpath(imported.directory)
        : root.directory;
      if (!within(root.directory, imported.directory))
        throw new Error("Imported directory outside enrolled repository");
    }
    if (new Set(providers.map((p) => p.id)).size !== providers.length)
      throw new Error("Duplicate provider IDs");
    const { store, snapshots } = await SessionStore.open(
      config.stateDirectory,
      redactor,
    );
    const service = new BridgeService(config, providers, redactor, store);
    try {
      for (const snapshot of snapshots) {
        service.sessions.set(snapshot.id, {
          snapshot,
          abort: new AbortController(),
          tail: Promise.resolve(),
          records: new RedactedRecords(redactor),
          received: snapshot.cursor,
        });
      }
      return service;
    } catch (error) {
      await store.close();
      throw error;
    }
  }
  discover(detail: CatalogDetail = "full") {
    // Exact owner secrets must be removed before truncation can split them.
    const providers = this.providers.map(({ create: _create, ...metadata }) => this.clean(metadata));
    return this.clean(
      providers.map(
        ({ id, label, models, available, reason, protocol, acp, acpVersion }) => ({
          id,
          label: clip(label, PAYLOAD_LIMITS.catalogLabelChars),
          models: detail === "full" ? models : capArray(models, PAYLOAD_LIMITS.catalogModelsPerProvider),
          available,
          ...(reason ? { reason: clip(reason, PAYLOAD_LIMITS.catalogReasonChars) } : {}),
          ...(protocol ? { protocol } : {}),
          ...(acpVersion ? { acpVersion } : {}),
          ...(acp
            ? {
                acp:
                  detail === "full"
                    ? acp
                    : {
                        protocolVersion: acp.protocolVersion,
                        authentication: acp.authentication,
                        capabilities: acp.capabilities,
                        ...(acp.agentInfo?.name ? { agentInfo: { name: clip(acp.agentInfo.name, PAYLOAD_LIMITS.catalogLabelChars) } } : {}),
                        authMethods: capArray(acp.authMethods, PAYLOAD_LIMITS.catalogAcpAuthMethods).map(method => ({
                          id: clip(method.id, PAYLOAD_LIMITS.identifierChars),
                          ...(method.name ? { name: clip(method.name, PAYLOAD_LIMITS.catalogLabelChars) } : {}),
                        })),
                      },
              }
            : {}),
          imports: capArray(
            this.clean(this.config.imports.filter((i) => i.provider === id)),
            PAYLOAD_LIMITS.catalogImportsPerProvider,
          ).map((i) => ({
            id: i.id,
            nativeId: clip(i.nativeId, PAYLOAD_LIMITS.identifierChars),
            model: clip(i.model, PAYLOAD_LIMITS.modelChars),
            directory: clip(i.directory, 4096),
          })),
        }),
      ),
    );
  }
  /** Application-owned capability, never exposed as an MCP argument. */
  installMutationGuard(guard: () => void) {
    this.mutationGuard = guard;
    return <T>(work: () => Promise<T>) => this.dispatchContext.run(true, work);
  }
  private assertMutationAllowed() {
    if (!this.dispatchContext.getStore()) this.mutationGuard?.();
  }
  list() {
    return [...this.sessions.values()].map((l) => this.public(l.snapshot));
  }
  /** Compact list for host payloads; internal routing keeps list() and its fingerprints. */
  listSummaries() {
    return this.clean([...this.sessions.values()].map((l) => compactSession(l.snapshot)));
  }
  read(id: string, cursor = 0, budget?: ReadBudget): FullRead {
    return this.readView(id, cursor, budget, "full");
  }
  /** Network view: compact by default; detail:full preserves the local snapshot fields. */
  readView(id: string, cursor: number | undefined, budget: ReadBudget | undefined, detail: "full"): FullRead;
  readView(id: string, cursor?: number, budget?: ReadBudget, detail?: "summary"): SummaryRead;
  readView(id: string, cursor: number | undefined, budget: ReadBudget | undefined, detail: ReadDetail): FullRead | SummaryRead;
  readView(id: string, cursor = 0, budget?: ReadBudget, detail: ReadDetail = "summary"): FullRead | SummaryRead {
    if (!Number.isSafeInteger(cursor) || cursor < 0)
      throw new Error("Invalid cursor");
    const s = this.get(id).snapshot;
    // Omit full tool payloads before a byte-budget fallback can change their type.
    const visibleEvents = detail === "summary"
      ? s.events.map(event => ({ ...event, event: compactEvent(event.event) }))
      : s.events;
    let header: Record<string, unknown>;
    let bounded: ReturnType<typeof boundEvents> | undefined;
    if (detail === "full") {
      header = s as unknown as Record<string, unknown>;
      bounded = budget ? boundEvents(visibleEvents, cursor, budget) : undefined;
    } else {
      const summaryHeader = compactSessionView(s);
      if (budget) {
        const maxChars = Math.max(1000, Math.min(budget.maxChars, 64000));
        const earliestCursor = s.events[0]?.cursor ?? s.cursor + 1;
        const baseOverhead = jsonBytes({
          ...summaryHeader,
          pending: [],
          pendingClipped: true,
          pendingTruncated: true,
          events: [],
          earliestCursor,
          truncated: false,
          hasMore: true,
          nextCursor: s.cursor + 1,
          payloadBytes: maxChars,
          clippedEvents: 1,
        }) - 2;
        const pendingBudget = Math.max(64, maxChars - baseOverhead - 256);
        const compactedPending = compactPending(summaryHeader.pending, pendingBudget);
        const fullHeader = {
          ...summaryHeader,
          pending: compactedPending.pending,
          ...(compactedPending.clipped ? { pendingClipped: true } : {}),
          ...(compactedPending.truncated ? { pendingTruncated: true } : {}),
        };
        const reserveBytes = jsonBytes({
          ...fullHeader,
          events: [],
          earliestCursor,
          truncated: false,
          hasMore: true,
          nextCursor: s.cursor + 1,
          payloadBytes: maxChars,
          clippedEvents: 1,
        }) - 2;
        header = fullHeader;
        bounded = boundEvents(visibleEvents, cursor, { ...budget, reserveBytes });
      } else {
        header = summaryHeader;
      }
    }
    const events = bounded?.events ?? visibleEvents.filter((e) => e.cursor > cursor);
    const page: Record<string, unknown> = {
      ...header,
      events,
      earliestCursor: s.events[0]?.cursor ?? s.cursor + 1,
      truncated: bounded?.truncated ?? cursor < (s.events[0]?.cursor ?? 1) - 1,
      ...(bounded
        ? {
            hasMore: bounded.hasMore,
            nextCursor: bounded.nextCursor,
            payloadBytes: bounded.bytes,
            clippedEvents: bounded.clippedEvents,
          }
        : {}),
    };
    const cleaned = this.clean(page);
    if (detail === "summary" && bounded) {
      (cleaned as { payloadBytes: number }).payloadBytes = jsonBytes(cleaned);
    }
    return cleaned as FullRead | SummaryRead;
  }
  monitor(options: { stallAfterMs?: number } = {}) {
    const stallAfterMs = options.stallAfterMs ?? this.config.stallAfterMs;
    if (
      !Number.isSafeInteger(stallAfterMs) ||
      stallAfterMs < 1 ||
      stallAfterMs > 86400000
    )
      throw new Error("Invalid stallAfterMs");
    return this.clean(
      [...this.sessions.values()].map((l) =>
        observeSession(l.snapshot, !!l.worker, stallAfterMs),
      ),
    );
  }
  async wait(
    id: string,
    afterCursor = 0,
    timeoutMs = 30000,
    signal?: AbortSignal,
    budget?: ReadBudget,
    detail: ReadDetail = "summary",
  ) {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0)
      throw new Error("Invalid timeoutMs");
    const deadline = performance.now() + Math.min(timeoutMs, 30000);
    while (true) {
      signal?.throwIfAborted();
      const snapshot = this.readView(id, afterCursor, budget, detail);
      if (
        snapshot.events.length ||
        snapshot.pending.length ||
        !["starting", "running"].includes(snapshot.status) ||
        this.closed ||
        performance.now() >= deadline
      )
        return snapshot;
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
        };
        const abort = () => {
          cleanup();
          const error = new Error("Wait aborted");
          error.name = "AbortError";
          reject(error);
        };
        const timer = setTimeout(
          () => {
            cleanup();
            resolve();
          },
          Math.min(50, Math.max(0, deadline - performance.now())),
        );
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) abort();
      });
    }
  }
  start(input: StartSession): Promise<SessionSnapshot> {
    const operation = this.startTail.then(async () => {
      this.assertMutationAllowed();
      if (this.closed) throw new Error("Bridge is closed");
      bounded(input.requestId, "requestId", 200);
      bounded(input.task, "task");
      const directory = await realpath(input.directory),
        root = this.config.roots.find((r) => within(r.directory, directory));
      if (!isAbsolute(input.directory) || !root)
        throw new Error("Directory is outside owner-enrolled roots");
      const fingerprint = digest(JSON.stringify({ ...input, directory }));
      const previous = [...this.sessions.values()].find(
        (l) => l.snapshot.requestId === input.requestId,
      );
      if (previous) {
        if (previous.snapshot.fingerprint !== fingerprint)
          throw new Error("requestId already used for different input");
        return this.public(previous.snapshot);
      }
      if (this.sessions.size >= this.config.maxSessions)
        throw new Error("Session capacity reached");
      const provider = this.provider(input.provider, input.model);
      const worktree = await createWorktree(
        root.directory,
        join(this.config.stateDirectory, "worktrees"),
      );
      const cwd = await realpath(
        join(worktree, relative(root.directory, directory)),
      );
      if (!within(worktree, cwd))
        throw new Error("Worker directory escapes worktree");
      const snapshot: SessionSnapshot = {
        id: randomUUID(),
        provider: input.provider,
        model: input.model,
        directory,
        worktree,
        cwd,
        status: "starting",
        turns: 1,
        task: input.task,
        taskHashes: [digest(input.task)],
        requestId: input.requestId,
        fingerprint,
        cursor: 0,
        events: [],
        pending: [],
      };
      const live: Live = {
        snapshot,
        abort: new AbortController(),
        tail: Promise.resolve(),
        records: new RedactedRecords(this.redactor),
        received: 0,
      };
      this.sessions.set(snapshot.id, live);
      await this.persist(live);
      try {
        if (live.abort.signal.aborted || this.closed)
          return this.public(snapshot);
        const worker = await provider.create({ model: input.model, redactor: this.redactor });
        if (live.abort.signal.aborted || this.closed) {
          await worker.close();
          return this.public(snapshot);
        }
        live.worker = worker;
        await worker.start(cwd, input.task);
        snapshot.nativeId = worker.nativeSessionId;
        if (live.abort.signal.aborted || this.closed) {
          await this.persist(live);
          return this.public(snapshot);
        }
        snapshot.status = "running";
        await this.persist(live);
        this.pump(live);
      } catch (error) {
        if (!live.abort.signal.aborted && !this.closed)
          await this.failControl(live, error);
      }
      return this.public(snapshot);
    });
    this.startTail = operation.catch(() => {});
    return operation;
  }
  attach(
    importId: string,
    task: string,
    requestId: string,
  ): Promise<SessionSnapshot> {
    const operation = this.startTail.then(async () => {
      this.assertMutationAllowed();
      if (this.closed) throw new Error("Bridge is closed");
      bounded(task, "task");
      bounded(requestId, "requestId", 200);
      const imported = this.config.imports.find((i) => i.id === importId);
      if (!imported) throw new Error("Session import is not enrolled by owner");
      const fingerprint = digest(JSON.stringify({ importId, task, requestId }));
      const existing = [...this.sessions.values()].find(
        (l) => l.snapshot.requestId === requestId,
      );
      if (existing) {
        if (existing.snapshot.fingerprint !== fingerprint)
          throw new Error("requestId already used for different input");
        return this.public(existing.snapshot);
      }
      if (
        [...this.sessions.values()].some(
          (l) =>
            ((l.snapshot.provider === imported.provider &&
              l.snapshot.nativeId === imported.nativeId) ||
              l.snapshot.worktree === imported.worktree) &&
            (l.snapshot.executionUncertain ||
              !["cancelled", "finished", "failed"].includes(l.snapshot.status)),
        )
      )
        throw new Error(
          "Imported session already managed or its execution outcome is unknown",
        );
      if (this.sessions.size >= this.config.maxSessions)
        throw new Error("Session capacity reached");
      const provider = this.provider(imported.provider, imported.model);
      const root = this.config.roots.find((r) =>
        within(r.directory, imported.directory!),
      )!;
      const cwd = await realpath(
        join(imported.worktree, relative(root.directory, imported.directory!)),
      );
      const snapshot: SessionSnapshot = {
        id: randomUUID(),
        importId,
        provider: imported.provider,
        model: imported.model,
        directory: imported.directory!,
        nativeId: imported.nativeId,
        worktree: imported.worktree,
        cwd,
        status: "starting",
        turns: 1,
        task,
        taskHashes: [digest(task)],
        requestId,
        fingerprint,
        cursor: 0,
        events: [],
        pending: [],
      };
      await this.validatePaths(snapshot);
      const live: Live = {
        snapshot,
        abort: new AbortController(),
        tail: Promise.resolve(),
        records: new RedactedRecords(this.redactor),
        received: 0,
      };
      this.sessions.set(snapshot.id, live);
      await this.persist(live);
      try {
        if (live.abort.signal.aborted || this.closed)
          return this.public(snapshot);
        const worker = provider.create({
          model: imported.model,
          resumeId: imported.nativeId,
          redactor: this.redactor,
        });
        live.worker = worker;
        await worker.start(cwd, task);
        snapshot.nativeId = worker.nativeSessionId ?? imported.nativeId;
        if (live.abort.signal.aborted || this.closed) {
          await this.persist(live);
          return this.public(snapshot);
        }
        snapshot.status = "running";
        await this.persist(live);
        this.pump(live);
      } catch (error) {
        if (!live.abort.signal.aborted && !this.closed)
          await this.failControl(live, error);
      }
      return this.public(snapshot);
    });
    this.startTail = operation.catch(() => {});
    return operation;
  }
  async respond(
    id: string,
    requestId: string,
    response: { allow?: boolean; answer?: string },
  ) {
    return this.lock(this.get(id), async (l) => {
      this.assertMutationAllowed();
      const s = l.snapshot,
        pending = s.pending.find((p) => p.id === requestId);
      if (!pending || !l.worker || s.status !== "awaiting_input")
        throw new Error("No live pending request");
      if (pending.type === "question") {
        if (
          pending.requiresHuman ||
          humanQuestionReason(pending.question) ||
          pending.options?.some((option) => humanQuestionReason(option))
        )
          throw new Error(
            "Human-only secure input requires the native authentication or consent handoff; an AI caller cannot approve it.",
          );
        bounded(response.answer ?? "", "answer");
        if (
          pending.options?.length &&
          !pending.options.includes(response.answer!) &&
          !pending.allowCustomAnswer
        )
          throw new Error("Answer must match an offered option");
      } else if (response.allow) {
        const permission = { ...pending.request };
        if (permission.cwd)
          permission.cwd = await realpath(permission.cwd).catch(
            () => undefined,
          );
        if (classifyPermission(permission, s.worktree).risk === "blocked")
          throw new Error("Blocked permission cannot be approved");
      }
      try {
        await l.worker.respond(requestId, {
          allow: pending.type === "question" || response.allow === true,
          answer: response.answer,
        });
      } catch (error) {
        if (error instanceof PendingRequestResolvedError) {
          s.pending = s.pending.filter((p) => p.id !== requestId);
          if (!s.pending.length) s.status = "running";
          await this.persist(l);
          return {
            ...this.public(s),
            responseSubmitted: false,
            requestResolved: true,
          };
        }
        await this.failControl(l, error);
        throw new Error(this.safeError(error));
      }
      s.lastActivityAt = new Date().toISOString();
      s.pending = s.pending.filter((p) => p.id !== requestId);
      s.status = s.pending.length ? "awaiting_input" : "running";
      await this.persist(l);
      return this.public(s);
    });
  }
  async followup(id: string, task: string) {
    bounded(task, "task");
    return this.lock(this.get(id), (l) => this.followupLocked(l, task));
  }
  async resume(id: string, task: string) {
    bounded(task, "task");
    return this.lock(this.get(id), (l) => this.resumeLocked(l, task));
  }
  async continueSession(id: string, task: string) {
    bounded(task, "task");
    return this.lock(this.get(id), (l) =>
      l.snapshot.status === "awaiting_review" && l.worker
        ? this.followupLocked(l, task)
        : this.resumeLocked(l, task),
    );
  }
  private async followupLocked(l: Live, task: string) {
    this.assertMutationAllowed();
    if (this.closed || l.abort.signal.aborted || l.snapshot.executionUncertain)
      throw new InstructionNotSubmittedError(
        "Bridge or session is closed or execution is uncertain",
      );
    if (l.snapshot.status !== "awaiting_review" || !l.worker)
      throw new InstructionNotSubmittedError(
        "Follow-up requires a completed live turn",
      );
    if (l.snapshot.turns >= this.config.maxTurns)
      throw new InstructionNotSubmittedError("Turn limit reached");
    if (
      (l.snapshot.taskHashes ?? [digest(l.snapshot.task)]).includes(
        digest(task),
      )
    )
      throw new InstructionNotSubmittedError(
        "Repeated identical follow-up rejected",
      );
    try {
      await l.worker.steer(task);
    } catch (error) {
      await this.failControl(l, error);
      throw new Error(this.safeError(error));
    }
    l.snapshot.task = task;
    (l.snapshot.taskHashes ??= []).push(digest(task));
    l.snapshot.turns++;
    l.snapshot.evidence = undefined;
    l.snapshot.status = "running";
    l.snapshot.lastActivityAt = new Date().toISOString();
    await this.persist(l);
    return this.public(l.snapshot);
  }
  private async resumeLocked(l: Live, task: string) {
    this.assertMutationAllowed();
    if (this.closed) throw new InstructionNotSubmittedError("Bridge is closed");
    const s = l.snapshot;
    if (s.executionUncertain)
      throw new InstructionNotSubmittedError(
        "Native execution outcome is unknown; owner reconciliation is required",
      );
    if (
      !(
        s.status === "interrupted" ||
        (s.status === "awaiting_review" && !l.worker)
      ) ||
      !s.nativeId
    )
      throw new InstructionNotSubmittedError(
        "Only disconnected sessions with a native ID can resume",
      );
    if (s.turns >= this.config.maxTurns)
      throw new InstructionNotSubmittedError("Turn limit reached");
    let worker: Worker;
    try {
      await this.validatePaths(s);
      worker = await this.provider(s.provider, s.model).create({
        model: s.model,
        resumeId: s.nativeId,
        redactor: this.redactor,
      });
    } catch {
      throw new InstructionNotSubmittedError(
        "Native resume validation failed before instruction submission",
      );
    }
    try {
      l.worker = worker;
      await worker.start(s.cwd, task);
    } catch (error) {
      if (l.abort.signal.aborted) return this.public(s);
      await this.failControl(l, error);
      throw new Error(this.safeError(error));
    }
    if (l.abort.signal.aborted) return this.public(s);
    l.worker = worker;
    l.abort = new AbortController();
    s.task = task;
    (s.taskHashes ??= []).push(digest(task));
    s.turns++;
    s.pending = [];
    s.evidence = undefined;
    s.error = undefined;
    s.status = "running";
    s.lastActivityAt = new Date().toISOString();
    s.nativeId = worker.nativeSessionId ?? s.nativeId;
    await this.persist(l);
    this.pump(l);
    return this.public(s);
  }
  private async failControl(l: Live, error: unknown) {
    l.snapshot.status = "failed";
    l.snapshot.error = this.safeError(error);
    l.snapshot.pending = [];
    l.abort.abort();
    await this.stop(l);
    await this.persist(l);
  }
  async verify(id: string): Promise<Evidence> {
    return this.lock(this.get(id), async (l) => {
      const s = l.snapshot;
      if (s.status !== "awaiting_review")
        throw new Error("Verification requires a completed turn");
      await this.validatePaths(s);
      const root = this.config.roots.find((r) =>
        within(r.directory, s.directory),
      )!;
      const before = await this.fingerprint(s);
      const result = await verifier(
        root.verify.executable,
        root.verify.args,
        this.redactor,
        root.verify.env,
      )(s.cwd, l.abort.signal);
      const after = await this.fingerprint(s);
      const summary = await changes(s.worktree);
      const evidence: Evidence = {
        id: randomUUID(),
        passed: result.passed && before === after,
        output: result.output,
        head: await git(s.worktree, ["rev-parse", "HEAD"]),
        contentHash: after,
        changes: summary,
      };
      s.evidence = evidence;
      await this.persist(l);
      return this.clean(evidence);
    });
  }
  async finish(id: string, evidenceId: string) {
    return this.lock(this.get(id), async (l) => {
      const s = l.snapshot;
      if (
        s.executionUncertain ||
        s.status !== "awaiting_review" ||
        !s.evidence?.passed ||
        s.evidence.id !== evidenceId
      )
        throw new Error("Passing current verification evidence is required");
      await this.validatePaths(s);
      if ((await this.fingerprint(s)) !== s.evidence.contentHash)
        throw new Error("Worktree changed after verification");
      l.abort.abort();
      const stopped = await this.stop(l);
      if (!stopped || (await this.fingerprint(s)) !== s.evidence.contentHash) {
        s.evidence = undefined;
        if (stopped) l.abort = new AbortController();
        else {
          s.status = "failed";
          s.error =
            "Worker shutdown was not acknowledged; native execution outcome is unknown.";
        }
        await this.persist(l);
        throw new Error(
          stopped
            ? "Worktree changed during worker shutdown; verify again"
            : "Worker shutdown was not acknowledged; inspect the native session before accepting work",
        );
      }
      s.status = "finished";
      await this.persist(l);
      return this.public(s);
    });
  }
  async cancel(id: string) {
    const live = this.get(id);
    live.abort.abort();
    const stopped = this.stop(live);
    return this.lock(live, async (l) => {
      if (["finished", "cancelled"].includes(l.snapshot.status))
        return this.public(l.snapshot);
      const interrupted = await stopped;
      if (!interrupted)
        l.snapshot.error =
          "Worker shutdown was not acknowledged; native execution outcome is unknown.";
      l.snapshot.pending = [];
      l.snapshot.status = interrupted ? "cancelled" : "failed";
      await this.persist(l);
      return this.public(l.snapshot);
    });
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    const stopping = new Map<Live, Promise<boolean>>();
    for (const l of this.sessions.values()) {
      l.abort.abort();
      stopping.set(l, this.stop(l));
    }
    await this.startTail;
    await Promise.all(
      [...this.sessions.values()].map((l) =>
        this.lock(l, async () => {
          l.abort.abort();
          await (stopping.get(l) ?? this.stop(l));
          if (
            ["starting", "running", "awaiting_input"].includes(
              l.snapshot.status,
            )
          ) {
            l.snapshot.status = "interrupted";
            l.snapshot.pending = [];
          }
          await this.persist(l);
        }),
      ),
    );
    await this.store.close();
  }
  private pump(l: Live) {
    const signal = l.abort.signal;
    void (async () => {
      try {
        while (!signal.aborted && l.worker) {
          const event = await l.worker.next(signal);
          await this.lock(l, async () => {
            if (
              signal.aborted ||
              ["failed", "cancelled", "finished", "interrupted"].includes(
                l.snapshot.status,
              )
            )
              return;
            const s = l.snapshot;
            s.lastActivityAt = new Date().toISOString();
            s.nativeId = l.worker?.nativeSessionId ?? s.nativeId;
            if (++l.received >= 10000)
              throw new Error("Session event limit reached");
            if (event.type === "output") {
              for (const line of l.records.push(event.text))
                this.event(l, { type: "output", text: line });
              await this.persist(l);
              return;
            }
            if (event.type === "completed" || event.type === "failed") {
              const finalOutput = l.records.end();
              if (finalOutput)
                this.event(l, { type: "output", text: finalOutput });
            }
            this.event(l, event);
            if (event.type === "pendingResolved") {
              s.pending = s.pending.filter((p) => p.id !== event.id);
              if (s.status === "awaiting_input" && !s.pending.length)
                s.status = "running";
            } else if (
              event.type === "question" ||
              event.type === "permission"
            ) {
              if (s.pending.some((p) => p.id === event.id))
                throw new Error("Duplicate pending request ID");
              if (s.pending.length >= 50)
                throw new Error("Pending request limit reached");
              s.pending.push(this.clean(annotatePending(event)));
              s.status = "awaiting_input";
            } else if (event.type === "completed") {
              if (s.pending.length)
                throw new Error("Worker completed with unresolved input");
              s.status = "awaiting_review";
            } else if (event.type === "failed") {
              s.status = "failed";
              s.error = this.redactor.redact(event.error);
              s.pending = [];
              l.abort.abort();
              await this.stop(l);
            }
            await this.persist(l);
          });
        }
      } catch (error) {
        if (!signal.aborted)
          await this.lock(l, async () => {
            if (
              signal.aborted ||
              ["cancelled", "finished", "interrupted"].includes(
                l.snapshot.status,
              )
            )
              return;
            await this.failControl(l, error);
          });
      }
    })();
  }
  private provider(id: string, model: string) {
    bounded(model, "model", 200);
    const provider = this.providers.find((p) => p.id === id);
    if (!provider?.available)
      throw new Error("Requested provider is unavailable");
    if (provider.models.length && !provider.models.includes(model))
      throw new Error("Requested model is not registered for this provider");
    return provider;
  }
  private get(id: string) {
    const l = this.sessions.get(id);
    if (!l) throw new Error("Unknown session");
    return l;
  }
  private async validatePaths(s: SessionSnapshot) {
    if (!this.config.roots.some((r) => within(r.directory, s.directory)))
      throw new Error("Session repository is no longer enrolled");
    const worktree = await realpath(s.worktree),
      cwd = await realpath(s.cwd),
      owned = await realpath(join(this.config.stateDirectory, "worktrees"));
    const imported =
      s.importId &&
      this.config.imports.find(
        (i) =>
          i.id === s.importId &&
          i.worktree === worktree &&
          i.provider === s.provider &&
          i.model === s.model,
      );
    if ((!within(owned, worktree) && !imported) || !within(worktree, cwd))
      throw new Error("Session path escapes owned worktrees");
    await verifyWorktree(worktree);
    const root = this.config.roots.find((r) =>
      within(r.directory, s.directory),
    )!;
    if (
      (await realpath(
        await git(worktree, [
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
        ]),
      )) !==
      (await realpath(
        await git(root.directory, [
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
        ]),
      ))
    )
      throw new Error("Session worktree belongs to a different repository");
  }
  private event(l: Live, event: WorkerEvent) {
    const safe = this.clean(event);
    if (safe.type === "output") safe.text = safe.text.slice(0, 16000);
    if (safe.type === "completed") safe.summary = safe.summary.slice(0, 16000);
    if (safe.type === "tool_call") {
      safe.name = safe.name.slice(0, 200);
      safe.kind = safe.kind?.slice(0, 80);
      safe.args = safe.args?.slice(0, 2000);
      safe.result = safe.result?.slice(0, 4000);
      safe.locations = safe.locations?.slice(0, 50).map(location => ({ path: location.path.slice(0, 4096), ...(location.line !== undefined ? { line: location.line } : {}) }));
    }
    if (safe.type === "plan") safe.entries = safe.entries.slice(0, 50).map(entry => ({ ...entry, content: entry.content.slice(0, 1000), status: entry.status?.slice(0, 40), priority: entry.priority?.slice(0, 40) }));
    if (safe.type === "notice") { safe.title = safe.title.slice(0, 200); safe.description = safe.description?.slice(0, 1000); }
    if (safe.type === "commands") safe.commands = safe.commands.slice(0, 100).map(command => ({ name: command.name.slice(0, 100), description: command.description?.slice(0, 240) }));
    if (safe.type === "mode") safe.currentModeId = safe.currentModeId.slice(0, 100);
    l.snapshot.events.push({
      cursor: ++l.snapshot.cursor,
      event: safe,
      timestamp: new Date().toISOString(),
    });
    l.snapshot.events = l.snapshot.events.slice(-this.config.maxEvents);
  }
  private stop(l: Live): Promise<boolean> {
    if (l.stopping) return l.stopping;
    const operation = this.stopWorker(l);
    l.stopping = operation;
    void operation
      .finally(() => {
        if (l.stopping === operation) l.stopping = undefined;
      })
      .catch(() => {});
    return operation;
  }
  private async stopWorker(l: Live) {
    if (!l.worker) return !l.snapshot.executionUncertain;
    const bounded = async (operation: Promise<unknown>): Promise<boolean> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          operation.then(
            () => true,
            () => false,
          ),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), 2000);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    const worker = l.worker;
    l.worker = undefined;
    if (
      l.snapshot.status === "starting" &&
      !(l.snapshot.nativeId ?? worker.nativeSessionId)
    )
      l.snapshot.executionUncertain = true;
    const interrupted = await bounded(
      Promise.resolve().then(() => worker?.cancel()),
    );
    const closed = await bounded(Promise.resolve().then(() => worker?.close()));
    if (!interrupted || !closed) l.snapshot.executionUncertain = true;
    return interrupted && closed && !l.snapshot.executionUncertain;
  }
  private async fingerprint(s: SessionSnapshot) {
    return digest(
      (await git(s.worktree, ["rev-parse", "HEAD"])) +
        "\0" +
        (await changes(s.worktree)).contentHash,
    );
  }
  private lock<T>(l: Live, operation: (live: Live) => Promise<T>): Promise<T> {
    const result = l.tail.then(() => operation(l));
    l.tail = result.catch(() => {});
    return result;
  }
  private clean<T>(value: T): T {
    return JSON.parse(this.redactor.json(value)) as T;
  }
  private public(snapshot: SessionSnapshot) {
    return this.clean(snapshot);
  }
  private safeError(error: unknown) {
    return this.redactor.redact(
      error instanceof Error ? error.message : String(error),
    );
  }
  private async persist(l: Live) {
    await this.store.save(l.snapshot);
  }
}

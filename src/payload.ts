import type { BridgeEvent, PendingRequest, SessionSnapshot } from './bridge/types.js';
import type { WorkerEvent } from './contracts.js';
import { capArray, clip } from './text.js';

export { capArray, clip } from './text.js';

/** Hard budgets for host-visible payloads. These bound context, not authority. */
export const PAYLOAD_LIMITS = {
  taskChars: 16000,
  requestIdChars: 200,
  titleChars: 200,
  identifierChars: 200,
  modelChars: 200,
  readEvents: 40,
  readChars: 12000,
  transportReadEvents: 20,
  transportReadChars: 6000,
  catalogModelsPerProvider: 40,
  catalogReasonChars: 240,
  catalogLabelChars: 120,
  catalogImportsPerProvider: 20,
  catalogAcpAuthMethods: 3,
  projectList: 50,
  projectTitleChars: 120,
  capabilitiesChars: 6000,
} as const;

export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

export interface ReadBudget {
  maxEvents: number;
  maxChars: number;
  /** Optional event-type filter, for example tool_call, plan and usage. */
  types?: readonly string[];
  /** Bytes already occupied by the enclosing response envelope (used by summary reads). */
  reserveBytes?: number;
}

export interface BoundedEvents {
  events: BridgeEvent[];
  hasMore: boolean;
  nextCursor?: number;
  truncated: boolean;
  bytes: number;
  clippedEvents: number;
}

function clipEvent(event: BridgeEvent, maxChars: number): BridgeEvent {
  const copy = { ...event, event: { ...event.event } } as BridgeEvent;
  const text = copy.event as Record<string, unknown>;
  const textBudget = Math.max(64, maxChars - 120);
  const fieldChars = Math.max(64, Math.floor(maxChars / 4));
  for (const key of ['text', 'summary', 'question', 'error']) {
    if (typeof text[key] === 'string' && text[key].length > textBudget) {
      text[key] = `${(text[key] as string).slice(0, Math.max(0, textBudget - 1))}…`;
    }
  }
  for (const key of ['args', 'result', 'description', 'title']) {
    if (typeof text[key] === 'string' && text[key].length > fieldChars) {
      text[key] = `${(text[key] as string).slice(0, Math.max(0, fieldChars - 1))}…`;
    }
  }
  if (copy.event.type === 'tool_call' && jsonBytes(copy) > maxChars) {
    if (copy.event.locations?.length) {
      const pathLimit = Math.max(32, Math.floor(fieldChars / 2));
      const trimmedLocations: NonNullable<typeof copy.event.locations> = [];
      for (const location of copy.event.locations) {
        const candidate = { ...location, path: clip(location.path, pathLimit) };
        const nextCopy: BridgeEvent = { ...copy, event: { ...copy.event, locations: [...trimmedLocations, candidate] } };
        if (jsonBytes(nextCopy) > maxChars) break;
        trimmedLocations.push(candidate);
      }
      if (trimmedLocations.length) copy.event.locations = trimmedLocations;
      else delete copy.event.locations;
    }
    if (jsonBytes(copy) > maxChars) {
      delete copy.event.args;
      delete copy.event.result;
      copy.event.name = clip(copy.event.name, Math.max(32, Math.floor(fieldChars / 2)));
    }
  }
  if (jsonBytes(copy) > maxChars) {
    const points = Array.from(`[${event.event.type} event clipped by bridge payload budget] ${JSON.stringify(event.event)}`);
    const replacement: BridgeEvent = {
      ...event,
      event: { type: 'output', text: '' },
    };
    // Budget serialized UTF-8 bytes, including JSON escapes, rather than JS chars.
    // Search code points so clipping cannot split a surrogate pair.
    let low = 0, high = points.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      replacement.event = { type: 'output', text: points.slice(0, middle).join('') + '…' };
      if (jsonBytes(replacement) <= maxChars) low = middle;
      else high = middle - 1;
    }
    replacement.event = { type: 'output', text: points.slice(0, low).join('') + '…' };
    return replacement;
  }
  return copy;
}

/** Return a bounded, cursor-correct event page. A single oversized event is clipped so the cursor can advance. */
export function boundEvents(events: readonly BridgeEvent[], cursor: number, budget: ReadBudget): BoundedEvents {
  const maxEvents = Math.max(1, Math.min(budget.maxEvents, 200));
  const maxChars = Math.max(1000, Math.min(budget.maxChars, 64000));
  const reserve = Math.max(0, Math.min(budget.reserveBytes ?? 0, maxChars - 256));
  const eventLimit = maxChars - reserve;
  const after = events.filter(event => event.cursor > cursor && (!budget.types?.length || budget.types.includes(event.event.type)));
  const selected: BridgeEvent[] = [];
  let bytes = 2;
  let clippedEvents = 0;
  let hasMore = false;
  for (let index = 0; index < after.length; index++) {
    if (selected.length >= maxEvents) { hasMore = true; break; }
    let event = after[index];
    let size = jsonBytes(event);
    if (bytes + size > eventLimit && selected.length === 0) {
      event = clipEvent(event, Math.max(200, eventLimit - 2));
      size = jsonBytes(event);
      clippedEvents++;
    }
    if (bytes + size + (selected.length ? 1 : 0) > eventLimit) { hasMore = true; break; }
    selected.push(event);
    bytes += size + (selected.length > 1 ? 1 : 0);
  }
  return {
    events: selected,
    hasMore,
    ...(hasMore && selected.length ? { nextCursor: selected.at(-1)!.cursor } : {}),
    // Reports a gap in retained history, independently of ordinary forward paging.
    truncated: cursor < (events[0]?.cursor ?? 1) - 1,
    bytes,
    clippedEvents,
  };
}

export type CatalogDetail = 'compact' | 'full';

export interface CapabilityManifest {
  contract: string;
  profile: string;
  routes: Record<string, { available: boolean; tools: string[]; limits?: Record<string, number>; reason?: string }>;
  status: string[];
  events: string[];
  transport: { compactEvents: boolean; detail: ReadDetail[]; sessionIdle: boolean };
}

/** A host-neutral route/limit card. It deliberately excludes tool schemas and provider catalogs. */
export function capabilityManifest(options: { t3: boolean; router: boolean }): CapabilityManifest {
  const bridgeTools = [
    'agent_capabilities', 'agent_discover', 'agent_sessions', 'agent_start', 'agent_monitor', 'agent_wait',
    'agent_read', 'agent_timeline', 'agent_respond', 'agent_followup', 'agent_verify', 'agent_finish', 'agent_cancel',
    'agent_resume', 'agent_attach', ...(options.router ? ['agent_dispatch'] : []),
  ];
  return {
    contract: 'grok-agent-bridge/1',
    profile: 'grok-agent-bridge/2',
    routes: {
      bridge: {
        available: true,
        tools: bridgeTools,
        limits: {
          taskChars: PAYLOAD_LIMITS.taskChars,
          requestIdChars: PAYLOAD_LIMITS.requestIdChars,
          readEvents: PAYLOAD_LIMITS.readEvents,
          readChars: PAYLOAD_LIMITS.readChars,
          transportReadEvents: PAYLOAD_LIMITS.transportReadEvents,
          transportReadChars: PAYLOAD_LIMITS.transportReadChars,
          catalogModelsPerProvider: PAYLOAD_LIMITS.catalogModelsPerProvider,
        },
      },
      t3: options.t3
        ? {
            available: true,
            tools: ['agent_t3_projects', 'agent_t3_spawn'],
            limits: {
              projectList: PAYLOAD_LIMITS.projectList,
              taskChars: PAYLOAD_LIMITS.taskChars,
              titleChars: PAYLOAD_LIMITS.titleChars,
            },
          }
        : {
            available: false,
            tools: [],
            reason: 'T3 connection is not configured; use the native T3 MCP route or enroll T3 Connect.',
          },
    },
    status: [
      'T3_SPAWN_UNCERTAIN', 'T3_SPAWN_REQUEST_CONFLICT', 'T3_SPAWN_SELECTION_MISMATCH',
      'T3_SPAWN_REJECTED', 'T3_SPAWN_RECEIPT_CAPACITY', 'T3_PROJECT_NOT_FOUND',
      'T3_PROVIDER_NOT_FOUND', 'T3_PROVIDER_UNAVAILABLE', 'T3_MODEL_NOT_FOUND',
      'T3_PROJECT_LIST_UNAVAILABLE', 'T3_PROVIDER_CATALOG_UNAVAILABLE', 'T3_SPAWN_UNAVAILABLE',
    ],
    events: ['output', 'question', 'permission', 'tool_call', 'plan', 'usage', 'notice', 'commands', 'mode', 'completed', 'failed'],
    transport: { compactEvents: true, detail: ['summary', 'full'], sessionIdle: true },
  };
}

/** Compact an observed session without losing review/recovery state. */
export function compactSession(snapshot: SessionSnapshot) {
  return {
    id: snapshot.id,
    provider: snapshot.provider,
    model: snapshot.model,
    status: snapshot.status,
    nativeId: snapshot.nativeId,
    directory: snapshot.directory,
    worktree: snapshot.worktree,
    requestId: snapshot.requestId,
    cursor: snapshot.cursor,
    pending: snapshot.pending.length,
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt,
    lastActivityAt: snapshot.lastActivityAt,
    error: snapshot.error ? clip(snapshot.error, 500) : undefined,
  };
}

export type ReadDetail = 'summary' | 'full';

/** Minimal session header for network reads; task/worktree/evidence stay local unless full detail is requested. */
export function compactSessionView(snapshot: SessionSnapshot) {
  return {
    id: snapshot.id,
    provider: snapshot.provider,
    model: snapshot.model,
    status: snapshot.status,
    ...(snapshot.nativeId ? { nativeId: snapshot.nativeId } : {}),
    turns: snapshot.turns,
    cursor: snapshot.cursor,
    pending: snapshot.pending,
    ...(snapshot.createdAt ? { createdAt: snapshot.createdAt } : {}),
    ...(snapshot.updatedAt ? { updatedAt: snapshot.updatedAt } : {}),
    ...(snapshot.lastActivityAt ? { lastActivityAt: snapshot.lastActivityAt } : {}),
    ...(snapshot.executionUncertain ? { executionUncertain: true } : {}),
    ...(snapshot.error ? { error: clip(snapshot.error, 500) } : {}),
  };
}

/** Strip bulky tool arguments/results from summary reads; full detail remains available by request. */
export function compactEvent(event: WorkerEvent): WorkerEvent {
  if (event.type !== 'tool_call') return event;
  const { args: _args, result: _result, ...rest } = event;
  return {
    ...rest,
    ...(rest.locations?.length ? { locations: rest.locations.slice(0, 10) } : {}),
  };
}

/** Bound pending requests for summary reads while preserving IDs and signaling detail: "full" when clipped. */
export function compactPending(
  pending: readonly PendingRequest[],
  maxBytes: number,
): { pending: PendingRequest[]; clipped: boolean; truncated: boolean } {
  if (!pending.length || jsonBytes(pending) <= maxBytes) {
    return { pending: [...pending], clipped: false, truncated: false };
  }
  const perItem = Math.max(40, Math.floor((maxBytes - 2) / pending.length) - 80);
  const shrunk = pending.map((item): PendingRequest => {
    const base = {
      ...(item.requiresHuman ? { requiresHuman: true } : {}),
      ...(item.reason ? { reason: clip(item.reason, Math.min(120, perItem)) } : {}),
    };
    if (item.type === 'question') {
      return {
        type: 'question',
        id: item.id,
        question: clip(item.question, perItem),
        ...(item.options?.length ? { options: capArray(item.options, 5).map(opt => clip(opt, 40)) } : {}),
        ...(item.allowCustomAnswer !== undefined ? { allowCustomAnswer: item.allowCustomAnswer } : {}),
        ...base,
      };
    }
    return {
      type: 'permission',
      id: item.id,
      request: {
        ...(item.request.executable ? { executable: clip(item.request.executable, 80) } : {}),
        ...(item.request.command ? { command: clip(item.request.command, Math.min(160, perItem)) } : {}),
        ...(item.request.cwd ? { cwd: clip(item.request.cwd, 200) } : {}),
        ...(item.request.description ? { description: clip(item.request.description, perItem) } : {}),
      },
      ...base,
    };
  });
  if (jsonBytes(shrunk) <= maxBytes) return { pending: shrunk, clipped: true, truncated: false };
  const minimal = pending.map((item): PendingRequest => (
    item.type === 'question'
      ? { type: 'question', id: item.id, question: '…', ...(item.requiresHuman ? { requiresHuman: true } : {}) }
      : { type: 'permission', id: item.id, request: {}, ...(item.requiresHuman ? { requiresHuman: true } : {}) }
  ));
  if (jsonBytes(minimal) <= maxBytes) return { pending: minimal, clipped: true, truncated: false };
  const kept: PendingRequest[] = [];
  for (const item of minimal) {
    if (jsonBytes([...kept, item]) > maxBytes) break;
    kept.push(item);
  }
  return { pending: kept, clipped: true, truncated: kept.length < minimal.length };
}


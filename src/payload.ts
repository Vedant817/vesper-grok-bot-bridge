import type { BridgeEvent, SessionSnapshot } from './bridge/types.js';

/** Hard budgets for host-visible payloads. These bound context, not authority. */
export const PAYLOAD_LIMITS = {
  taskChars: 16000,
  requestIdChars: 200,
  titleChars: 200,
  identifierChars: 200,
  modelChars: 200,
  readEvents: 40,
  readChars: 12000,
  catalogModelsPerProvider: 40,
  catalogReasonChars: 240,
  catalogLabelChars: 120,
  catalogImportsPerProvider: 20,
  catalogAcpAuthMethods: 3,
  projectList: 50,
  projectTitleChars: 120,
  capabilitiesChars: 6000,
} as const;

export function clip(value: unknown, max: number): string {
  const text = String(value ?? '');
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
}

export function capArray<T>(values: readonly T[] | undefined, max: number): T[] {
  return Array.isArray(values) ? values.slice(0, max) : [];
}

export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

export interface ReadBudget {
  maxEvents: number;
  maxChars: number;
  /** Optional event-type filter, for example tool_call, plan and usage. */
  types?: readonly string[];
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
  const fieldChars = Math.max(64, Math.floor(maxChars / 4));
  for (const key of ['text', 'summary', 'question', 'error']) {
    if (typeof text[key] === 'string' && text[key].length > maxChars) {
      text[key] = `${(text[key] as string).slice(0, Math.max(0, maxChars - 1))}…`;
    }
  }
  for (const key of ['args', 'result', 'description', 'title']) {
    if (typeof text[key] === 'string' && text[key].length > fieldChars) {
      text[key] = `${(text[key] as string).slice(0, Math.max(0, fieldChars - 1))}…`;
    }
  }
  if (jsonBytes(copy) > maxChars) {
    const serialized = JSON.stringify(event.event);
    return {
      ...event,
      event: {
        type: 'output',
        text: clip(`[${event.event.type} event clipped by bridge payload budget] ${serialized}`, Math.max(256, maxChars - 64)),
      },
    } as BridgeEvent;
  }
  return copy;
}

/** Return a bounded, cursor-correct event page. A single oversized event is clipped so the cursor can advance. */
export function boundEvents(events: readonly BridgeEvent[], cursor: number, budget: ReadBudget): BoundedEvents {
  const maxEvents = Math.max(1, Math.min(budget.maxEvents, 200));
  const maxChars = Math.max(1000, Math.min(budget.maxChars, 64000));
  const after = events.filter(event => event.cursor > cursor && (!budget.types?.length || budget.types.includes(event.event.type)));
  const selected: BridgeEvent[] = [];
  let bytes = 2;
  let clippedEvents = 0;
  let hasMore = false;
  for (let index = 0; index < after.length; index++) {
    if (selected.length >= maxEvents) { hasMore = true; break; }
    let event = after[index];
    let size = jsonBytes(event);
    if (size > maxChars && selected.length === 0) {
      event = clipEvent(event, Math.max(256, maxChars - 200));
      size = jsonBytes(event);
      clippedEvents++;
    }
    if (bytes + size + (selected.length ? 1 : 0) > maxChars) { hasMore = true; break; }
    selected.push(event);
    bytes += size + (selected.length > 1 ? 1 : 0);
  }
  return {
    events: selected,
    hasMore,
    ...(hasMore && selected.length ? { nextCursor: selected.at(-1)!.cursor } : {}),
    truncated: cursor < (events[0]?.cursor ?? 1) - 1,
    bytes,
    clippedEvents,
  };
}

export type CatalogDetail = 'compact' | 'full';

export interface CapabilityManifest {
  contract: string;
  routes: Record<string, { available: boolean; tools: string[]; limits?: Record<string, number>; reason?: string }>;
  status: string[];
  events: string[];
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
    routes: {
      bridge: {
        available: true,
        tools: bridgeTools,
        limits: {
          taskChars: PAYLOAD_LIMITS.taskChars,
          requestIdChars: PAYLOAD_LIMITS.requestIdChars,
          readEvents: PAYLOAD_LIMITS.readEvents,
          readChars: PAYLOAD_LIMITS.readChars,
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

# Status words and payload budgets

Use `agent_capabilities` before a task. It returns the available routes and the exact limits without a provider catalog. The status words below are machine-readable on purpose: relay the meaning in plain language, and never retry an uncertain mutation another way.

## Route selection

| Route | Available when | Tools | Use for |
| --- | --- | --- | --- |
| `bridge` | A bridge owner configuration is loaded | `agent_*` | Owner-enrolled repositories and native CLI/ACP sessions, with verification evidence. |
| `t3` | The owner configuration contains a valid `t3` block | `agent_t3_projects`, `agent_t3_spawn` | A native T3 Code thread. No bridge worktree and no CLI fallback. |

The T3 template uses T3's own MCP server directly. The bridge's `t3` route is a separate optional configuration; it does not install or replace T3.

## Bridge session outcomes

| Field / word | Meaning | Safe next action |
| --- | --- | --- |
| `instructionSubmitted: true` | The instruction reached the native worker. | Read the session and supervise; do not resend the same instruction. |
| `instructionSubmitted: false` | The instruction was not submitted, or the operation was observed rather than submitted. | Inspect the session; start independent work with a new `taskKey`. |
| `executionUncertain: true` | A native mutation may have happened and the outcome is unknown. | Reconcile the original receipt/session; never replay it through another tool. |
| `prepared` | A durable routing or spawn receipt exists before the native mutation. | Inspect the target; do not create a second mutation for the same request. |
| `awaiting_review` | The worker ended a turn. It is not proof of success. | Read the result, run `agent_verify`, then finish or send a corrective follow-up. |
| `interrupted` | The bridge restarted or the session disconnected. | Resume explicitly only when a native ID exists and the original scope is known. |
| `stalledWarning: true` | No recent activity. This is a warning, not a proven failure. | Inspect health before cancel/retry; do not assume failure. |

## Native T3 spawn outcomes

| Word | Meaning | Safe next action |
| --- | --- | --- |
| `mutationState: submitted` | T3 confirmed `threadId` (and usually `runId`). | Use the returned thread ID; do not launch again. |
| `T3_SPAWN_UNAVAILABLE` | The bridge could not connect to the configured T3 endpoint. | Check T3/OAuth/endpoint; no launch receipt was created. |
| `T3_PROJECT_LIST_UNAVAILABLE` | `t3_project_list` failed. | Fix the T3 connection; nothing was launched. |
| `T3_PROJECT_NOT_FOUND` | The exact project ID is not in the live list. | Run `agent_t3_projects`; choose the exact ID. |
| `T3_PROVIDER_CATALOG_UNAVAILABLE` | `orchestrator_capabilities` failed. | Fix the T3 connection; nothing was launched. |
| `T3_PROVIDER_NOT_FOUND` | The exact provider is not in the live catalog. | Run `agent_discover`; choose an available provider. |
| `T3_PROVIDER_UNAVAILABLE` | The provider cannot run a child task. | Choose another provider; do not force the launch. |
| `T3_MODEL_NOT_FOUND` | The exact model is not in that provider's catalog. | Choose an exact available model. |
| `T3_SPAWN_UNCERTAIN` | A prepared receipt may have reached T3, or the response was unreadable. | Inspect T3 threads for the project. Do not replay the same `requestId`; use a new one only after reconciliation. |
| `T3_SPAWN_REQUEST_CONFLICT` | The same `requestId` was used with different input. | Use a new `requestId` for the new input. |
| `T3_SPAWN_SELECTION_MISMATCH` | T3 reported a different provider/model; the bridge interrupted that launch. | Inspect the thread, then use a new request. |
| `T3_SPAWN_REJECTED` | The receipt is known rejected; no valid spawn exists. | Inspect T3, then use a new `requestId`. |
| `T3_SPAWN_RECEIPT_CAPACITY` | The local receipt store is full of uncertain launches. | Reconcile the T3 threads and clear stale receipts deliberately; do not delete them blindly. |

## Activity timeline

`agent_timeline` returns normalized CLI activity after a cursor:

- `tool_call` — tool/command ID, name, kind, status, bounded redacted args/result and affected paths. The same ID is reported again when the call finishes.
- `plan` — plan entries and status.
- `usage` — context/token usage and cost when the provider supplies it.
- `notice`, `commands`, `mode` — native warnings, slash commands and mode changes.

Unfiltered `agent_read` returns every event type, including text and approvals. `agent_timeline` defaults to the activity types; both accept a `types` filter. A tool call reported as completed is the CLI's claim, not independent verification.

## Read pages

`agent_read` and `agent_wait` default to a compact transport view. Use `detail: "full"` when the task, worktree, fingerprint or evidence fields are required. `agent_timeline` is compact. Pages return:

- `events` — the page after `cursor`.
- `hasMore` — more events are available.
- `nextCursor` — pass this back as `cursor`.
- `payloadBytes` — approximate JSON bytes in the event page.
- `clippedEvents` — an oversized event was clipped so the cursor can advance.
- `truncated` — the requested cursor was older than retained history; `earliestCursor` shows the oldest retained cursor.

Summary views omit tool `args`/`result`; request full detail for those bounded summaries. The HTTP `/mcp` table also exposes authenticated `/healthz` counters and returns `429` with `Retry-After` at capacity.

## Limits

| Budget | Default | Hard cap |
| --- | ---: | ---: |
| Task / instruction | 16,000 chars | 16,000 |
| Request ID | 200 chars | 200 |
| Transport read events | 20 | 200 |
| Transport read characters | 6,000 | 64,000 |
| Wait events / characters | 20 / 6,000 | 200 / 64,000 |
| MCP session idle TTL | 15 minutes | 24 hours |
| Models per provider in compact discovery | 40 | 40 |
| ACP auth methods in compact discovery | 3 | 3 |
| T3 project list | 50 | 100 |
| T3 spawn title | 200 | 200 |
| Capability manifest | — | 6,000 chars |

Limits bound host context; they do not grant permission. Native approvals, provider limits and human-only handoffs remain authoritative.

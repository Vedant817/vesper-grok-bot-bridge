# Architecture

Current governance: [audit](architecture/AUDIT.md), [module registry](../MODULES.yaml), [portability guide](architecture/PORTABILITY.md), [domain context](../CONTEXT.md) and [ADRs](adr/). `SYSTEM_DESIGN.md` is a historical design record; this file and the registries own the current decisions.

Owner configuration selects the source repository, external state directory, worker adapter, Grok model, verifier and finite limits. application.ts serializes runs, creates detached linked worktrees from committed HEAD, performs optional setup and constructs the supervisor. Worker/model output cannot change configuration.

Supervisor.run enforces linked-worktree identity before starting a worker. Output is buffered into redacted records and cold storage. Permission events go to deterministic policy. Technical questions go to Grok with a goal, bounded context and optional exact choices; approval-shaped questions stop. A completed turn invokes the verifier, captures git/AST summaries and asks Grok to evaluate evidence. Acceptance requires both verifier and model approval. Failure steers the worker until a repetition guard, event/turn cap or deadline stops it. Cancel and close have bounded cleanup waits.

Worker and Reasoner are narrow interfaces. RpcWorker shares bounded queues, request correlation, unknown-method rejection and closing behavior across ACP/Codex. McpConnection uses the official SDK for HTTP/SSE framing and negotiation. T3 uses observed MCP contracts rather than invented private RPC methods.

Memory stores redacted JSON by SHA-256 and evicts working records by UTF-8 bytes. Disk cold storage satisfies persistence without SQLite. Changes hashes full tracked diffs as streams and all regular untracked files with framed per-file digests. AST summaries include names, not bodies. TypeScript is pinned to its stable compiler API.

`SessionStore` owns the bridge state directory's owner lease, atomic snapshot writes and restart-recovery policy. `BridgeService` delegates persistence and no longer implements owner-file or temporary-file mechanics itself.

runTaskGraph validates dependencies before side effects, executes sequentially and skips dependents after noncompletion. Separate worktrees are retained; code is not implicitly merged. Dependency paths are read-only context.

HTTP sessions preserve request cancellation controllers. Every HTTP request authenticates and passes host/origin checks. Fixed error payloads avoid leaking provider-generated fragments. Stdio emits protocol frames only on stdout.

Host-visible payloads are budgeted. `agent_capabilities` returns a route/limit card, `agent_discover` is compact unless full ACP metadata is requested, `agent_sessions` returns summaries, and `agent_read`/`agent_timeline`/`agent_wait` return cursor-correct pages with `hasMore`, `nextCursor`, `payloadBytes` and `clippedEvents`. The current transport profile defaults reads to compact deltas and 20 events/6,000 characters; `detail: "full"` exposes local snapshot fields. `/mcp` sessions have an idle TTL, authenticated `/healthz` counters and `429`/`Retry-After` admission. `agent_timeline` carries normalized tool calls, plans, usage, notices, commands and mode changes from ACP, Codex app-server and Claude stream-json. The optional native T3 spawn route prepares a durable receipt before `t3_thread_launch`; because T3 has no launch idempotency key, an unconfirmed receipt is never replayed.

## Trust boundaries

- Worktrees isolate tracked edits, not OS authority. Workers may still reach home-directory credentials, network or sibling directories unless external controls prevent it.
- The owner verifier and its test files must be trustworthy. Exit status is not proof that assertions are sufficient or immune to worker edits.
- Workers may execute operations without requesting permission. The firewall covers only intercepted requests.
- Tool/repository output is untrusted model input. Grok has no shell/network tools in this package, and its decisions cannot grant permissions.
- Pattern filtering cannot prove universal command safety or identify every secret. Unknown actions are refused.

Production rollout still requires scoped credentials, OS isolation, real-provider acceptance, hosted CI evidence, retention rules and any desired cross-process/crash-recovery controls. Fixture success is not production proof.

## Current boundaries

- `core-contracts` and `runtime-evidence` are shared foundations; they do not import application layers.
- `provider-adapters` implement the `Worker` contract and do not import the bridge, Connect, managed runtime or remote ingress.
- `bridge-core` owns sessions, routing, evidence and host-visible bridge behavior.
- `mcp-protocol` owns MCP transport/server construction; `host-payload` owns bounded host views.
- `t3-integration` owns T3 threads and outward Connect; `remote-access` owns the inward remote listener. They remain separate.
- `managed-runtime` owns installation, credentials, daemon lifecycle and the stdio proxy.
- `cli-entrypoints` are executable edges; command behavior belongs in the owning module.
- `npm run arch:check` enforces module coverage, zero relative-import cycles and the stable layer rules. Module dependency guidance is in [MODULES.yaml](../MODULES.yaml).

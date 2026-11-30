# Verification and remaining acceptance gates

## CodeRabbit follow-up (ACP v2 tools, T3 drain/interrupt, summary pending budget, 0.1.2 docs): 2026-11-30

- Addressed the actionable CodeRabbit findings on `cc3cbc1`: ACP v2 multi-turn tool map eviction/reset, `T3Spawner.close()` drain before daemon lease release, non-blocking diagnostic persistence before `t3_thread_interrupt` on selection mismatch, summary response budgeting including oversized `pending` requests (preserving IDs with `pendingClipped` and full retrieval via `detail: "full"`), and `0.1.2` alignment in `community/cli/PROFILE.md`, `docs/GETTING_STARTED.md` and `docs/CONNECTING_BOTS.md`.
- Focused regression across ACP v2, T3 spawn, managed runtime, bridge, payload and bridge MCP: **96 passed across 6 files**. Full local serial suite: **468 passed, 1 skipped, zero failures across 42 files** in 337.48 seconds. `npm run lint`, `npm run arch:check` (63 source files, 220 relative edges, 12 modules, zero cycles) and `npm run build` passed. Fresh hosted checks remain required on the new head commit before merge.

## Transport, timeout, summary-budget and discovery ID follow-up: 2026-11-30

- External review of `cc3cbc1` flagged four P2 issues: summary/timeline page budgets could convert oversized `tool_call` events into `output` events containing uncompacted tool arguments/results; `agent_t3_spawn` fell through to the generic 30-second MCP tool timeout despite its 60-second inner launch budget; idle session expiry and admission reaping could close an `/mcp` session during an active POST RPC; and `discover()` clipped enrolled import IDs at 200 characters, breaking `agent_attach` for valid 201-256 character IDs.
- `BridgeService.readView()` now compacts summary events before applying `boundEvents()`; `toolTimeout()` gives `agent_t3_spawn` the 600,000 ms long-running operation timeout; `serveHttp()` tracks in-flight POST responses so active RPCs pause idle expiration and avoid admission reaping (passive GET subscriptions do not suspend idle expiry); and `BridgeService.discover()` preserves `imports[].id` verbatim in both `compact` and `full` views.
- Focused regression tests in `tests/bridge.test.ts` and `tests/mcp.test.ts` (38 passed across 2 files) and the full local serial suite passed: **463 passed, 1 skipped, zero failures across 42 files** in 312.29 seconds. `npm run lint`, `npm run arch:check` (63 source files, 220 relative edges, 12 modules, zero cycles) and `npm run build` passed. Fresh hosted checks remain required on the new head commit before merge.

## Transport admission and T3 project confirmation follow-up: 2026-11-30

- A subsequent review batch exposed three further defects: legacy SSE bypassed the configured HTTP session cap; legacy T3 launches could lack confirmed project identity; Codex reported zero changed files before receiving change metadata. Five failing regression cases reproduced these defects before correction.
- HTTP/SSE now share the configured admission budget, health count and 429/Retry-After response; real connections in both orders verify reservation, closure and replacement capacity. T3 requires exact project evidence from launch or the workspace-bound thread read. Codex omits unknown file-change counts and redacts cached metadata before use.
- Focused HTTP/SSE, T3 selection/spawn, adapters, ACP v2, native sessions and session store: **93 passed across seven files**. Tests also verify the exact summary omission count and that malformed v2 acceptance is caught without an unhandled rejection.
- Final local serial suite: **459 passed, 1 skipped, zero failures across 42 files**, in 263.62 seconds. Lint, architecture (63 files, 220 relative edges, 12 modules, zero cycles), build and redacted source/docs scans passed. Fresh hosted results remain required for the pushed follow-up.
- Package dry-run/prepack succeeded: 349 entries, 1,028,483 packed bytes and 2,704,178 unpacked bytes at this checkpoint. No package was published.
- Other comments were checked against control flow and the current ACP v2 specification. No raw fallback, uncertain-turn release, redacted durable identities or automatic stale-lock deletion was introduced. The existing manual acquisition-guard recovery remains a documented limitation; no live accounts were exercised.

## Resume, ACP and page-boundary review follow-up: 2026-11-30

- External review of `b90a443` identified the missing owner redactor during worker reconstruction and first-event page sizing that omitted array delimiters. Before the fixes, focused tests reproduced four failures: resumed metadata exposure, unredacted ACP v2 buffered text and both 999/1000-byte page stalls.
- Resume creation now receives the shared redactor; paging includes array overhead; ACP v2 redacts assembled output after chunk/upsert buffering. All three worker creation paths (start, attach, resume) were inspected.
- Focused bridge, payload, ACP, adapter, native-session/lifecycle and safety regression: **134 passed across seven files**. Additional whole-message, ten-minute accepted-turn and real stdio failure tests: **30 passed across two files**. These overlapping runs are not added together as a unique test count.
- The stdio tests deliberately make the Claude redactor throw in assistant and user tool metadata. Both close safely without returning a raw block. Uncertain ACP work stays active until native state or explicit cancellation confirms its outcome; the history-gap flag retains its existing contract. See [review decisions](PR1_REVIEW.md#review-suggestions-verified-without-a-behavior-change).
- Final local serial suite on this follow-up tree: **453 passed, 1 skipped, zero failures across 42 files**, in 275.94 seconds. Lint, architecture (63 source files, 220 relative edges, 12 modules, zero cycles), build and diff checks passed. Fresh hosted checks remain required for the pushed follow-up before merge. No live account, provider turn, startup registration or package publication is part of this check.
- Redacted Gitleaks directory scans found no matches in source or docs. The tests scan reported two pre-existing redaction fixtures (`tests/core.test.ts` and `tests/provider-discovery.test.ts`); that unfiltered scan exits nonzero and is not reported as a clean full-tree scan.

## T3 completion redaction follow-up: 2026-11-30

- External review of `59955c2` reproduced an owner-secret prefix leak in T3 completion summaries: item and fallback summary limits ran before the owner redactor. Three synthetic tests first failed for plain text, nested text and the non-array fallback.
- The T3 worker now redacts complete items before either summary budget. The bridge provider factory and legacy composition root pass the owner redactor through; the legacy root also supplies the existing ACP/Codex redactor options. The omission footer is included in the total summary budget.
- Focused T3 selection/spawn, legacy application and native adapter regression: **44 passed across four files**. Lint, architecture (63 files, 220 edges, 12 modules, zero cycles), build and diff checks passed.
- The prior 440-pass full-suite result belongs to the previous remediation tree. Fresh hosted full-suite results are required for the follow-up commit; no live accounts or credentials were used in the reproduction.

## Full PR review remediation checkpoint: 2026-11-30

- Reviewed the full `origin/main...bb052d2` integration diff with independent adapter/transport, session/T3/payload and installation/governance reviews, followed by primary-agent reproduction and integration. See [PR1_REVIEW.md](PR1_REVIEW.md) for findings and scope.
- Corrected ACP permission evidence, v2 snapshot/upsert/resume/version handling, pre-clipping redaction, T3 launch identity/uncertainty/deduplication and durable bounds, byte-safe event paging, architecture enforcement and Windows startup migration. The source candidate uses WSF/JScript rather than requiring optional VBScript; physical reboot acceptance is still separate.
- Regression tests first reproduced the permission, clipping, protocol-version, paging, selection and receipt failures. Focused ACP/adapter/T3/startup/architecture verification passed 56 tests across five files after the final protocol guard.
- Final local serial suite on the completed remediation tree: **440 passed, 1 skipped, zero failures across 42 files** in 267.45 seconds. This includes the real Windows WSF exit-code/Unicode test; the old missing-VBScript failure is resolved in the source candidate.
- `npm run lint`, `npm run arch:check` (63 files, 218 relative edges, 12 modules, zero cycles), `npm run build` and dependency audit passed; the audit found zero vulnerabilities. Gitleaks directory scans of source and docs reported no leaks. Review/ADR/notice documentation links resolve.
- The packed CLI acceptance test and both HTTP/SSE/ACP fixture labs passed locally during remediation. Fresh hosted checks on the final pushed commit remain required before merge; earlier `bb052d2` checks are not substituted for them.
- Verified and preserved MIT notices for the three copied skill packs at their pinned revisions; updated `UPSTREAM.yaml`. No package was published, OS optional feature enabled, or owner startup registration changed during verification.

## Hosted community test environment checkpoint: 2026-11-30

- Selected standard GitHub Actions runners for this public repository, using existing authenticated GitHub access. No external sandbox subscription or public bridge deployment was provisioned.
- Added four serial regression jobs (Ubuntu/Windows, Node 22/24) and two independent community acceptance jobs (Ubuntu/Windows, Node 24), plus manual-dispatch support. The acceptance jobs also run the HTTP/SSE connection lab and ACP fixture conformance.
- `npm run test:package` passed on Windows / Node v22.23.3, including a rerun after review fixes. All seven assertions groups passed: packed CLI, setup, discovery, fixture turn, failed verifier, passing evidence/finish and retained evidence after restart. Temporary daemon, managed home and exact user PATH entry were cleaned up.
- `npm run connection:lab` passed all checks; `npm run conformance:providers` passed ACP v1/v2 fixture gates. Installed OpenCode failed discovery in this run; it is an informational real-provider result and not a fixture gate. No live model turn was submitted.
- Type checks, architecture check, prepack build, script syntax, workflow YAML parsing and 117 local documentation links passed. Dependency audit reported zero vulnerabilities.
- Independent read-only review identified concurrency-group collisions across fork branches and PATH cleanup skipped after shutdown failure. Both were fixed before publication: existing ref-scoped concurrency was retained, and PATH cleanup now runs in an independent finally block while potentially live state is retained.
- Redacted Gitleaks scan of the 50 outgoing baseline commits found no leaks. This is scanner evidence, not a complete security certification.
- Full local serial regression rerun: **402 passed, 1 skipped, 1 failed** across 40 files in 296.41 seconds. The sole failure remains `tests/managed-install.test.ts:177` (Windows logon trampoline expected exit 23, observed 1). The suite is not green.
- A separate local `cscript` canary reproduced the startup limitation with `Can't find script engine "VBScript"`. Existing tests remain unchanged; no OS optional feature was installed to suppress that failure.
- Hosted results are pending until the review branch runs. This checkpoint does not claim non-Windows, reboot, live-session survival, public OAuth UI or authenticated provider acceptance.

## Community installation documentation checkpoint: 2026-11-30

- Registry metadata confirmed `grok-bot-mcp-agent@0.1.2` exists with the `grok-agent-bridge` binary and Node `>=22` requirement.
- Installed the published package into a disposable npm prefix without a Vesper source checkout. CLI help and the shipped `runtime-lock.json` were present. Initial installation omitted optional dependencies and lifecycle scripts; managed setup subsequently used its normal dependency installation.
- Ran the published CLI's real `setup --repository ... --home ... --no-autostart --no-clients` against a disposable committed Git project containing a Node test and npm `check` script. Result: `enrollment.enrolled: true`, `enrollmentRequired: false`; `doctor` reported `healthy: true`, one enrolled root, credential `ok`, launcher `present`, autostart `disabled`. The sample check asserted addition results; no provider task was launched.
- Stopped the temporary daemon successfully, removed its exact added user PATH entry and deleted its disposable package/project/managed home. No production bridge enrollment, client registration, account login, startup registration or public ingress was part of this smoke test.
- Checked 111 local links and heading anchors across the nine installation/community guides; all resolved. `npm pack --dry-run --json` included the updated README and `docs/GETTING_STARTED.md`.
- `npm run lint`, `npm run arch:check` (63 source files, 215 relative edges, 12 modules, zero cycles) and `npm run build` passed.
- `npm test -- --no-file-parallelism --maxWorkers 1`: **402 passed, 1 skipped, 1 failed** across 40 files (243.39 seconds). The sole failure reproduced the previously recorded Windows logon-trampoline test at `tests/managed-install.test.ts:177`: expected exit code 23, observed 1. The full suite did not pass.
- These are local Windows/package checks, not graphical installer, non-Windows startup, cloud OAuth UI, provider-turn or nontechnical usability-study acceptance. The documentation edits are local and have not been published to npm or GitHub.

## Provider conformance checkpoint: 2026-11-29

- `npm run conformance:providers` passed. It created a disposable repo/state, ran the real bridge over MCP for ACP v1 and v2 fixtures, and probed installed CLIs read-only.
- Real discovery: Codex `0.172.0` (app-server, 10 models), Claude Code `2.1.332` (stream-json executable), OpenCode `2.4.2` (ACP v1, 621 models), Grok Build `1.0.92` (ACP v1, cached-token/grok.com auth). Antigravity and T3 were unavailable on this host.
- ACP v1 fixture passed start, timeline, permission, cancel. ACP v2 fixture passed start, message/tool/plan updates, idle completion and cancel. Real OpenCode and Grok Build both rejected the ACP v2 probe as `not-v2`; they remain v1 providers.
- No real provider credentials or live turns were used. The tested connection matrix and UX guidance are in [CONNECTIONS_MATRIX.md](CONNECTIONS_MATRIX.md) and [CONNECTING_BOTS.md](CONNECTING_BOTS.md); raw evidence is [conformance/2026-11-29.json](conformance/2026-11-29.json).
- `npm run connection:lab` passed: bearer rejection without a token, Streamable HTTP initialize/tool calls, legacy SSE fallback, capability profile, session list and authenticated `/healthz`. It does not emulate hosted Grok/ChatGPT/Claude/Muse OAuth UIs or public ingress.
- Limits: fixture certifications are not live-provider certifications. Codex/Claude live sessions, ACP v2 real agents, T3 and cloud-bot OAuth remain separate acceptance gates.

## ACP v2 Preview checkpoint: 2026-11-29

- ACP v2 is opt-in per provider (`acpVersion: 2` / `provider add --acp-version 2`); ACP v1 remains the default. Initialization rejects an explicit v2 request if the agent negotiates v1 instead of silently downgrading.
- The adapter maps v2 `session/prompt` acknowledgement (`messageId`) separately from turn completion (`state_update: idle` with a stop reason), whole-message upserts, `tool_call_update`, `plan_update` and v2 permission subjects. Discovery reports v2 `info`/`capabilities` and resumable sessions.
- New tests: **3 ACP v2 tests** (prompt lifecycle/upserts, no silent downgrade, v2 discovery) and one provider-CLI v2 enrollment test. Regression: **45 tests across 5 ACP/provider files passed**.
- Limits: ACP v2 is Preview; remote transports and prompt steering/queueing are not in the preview. No live v2 agent was exercised. Session-host requirements now explicitly carry the negotiated version, `messageId`, `idempotencyKey`, `replay_complete`, background and child-session state.
- Full serial suite after this checkpoint: **402 passed, 1 skipped, 1 failed**; the only failure is the known `managed-install.test.ts` Windows VBScript trampoline test. Excluding it: **380 passed, 1 skipped**.

## Transport hardening checkpoint: 2026-11-29

- `npm run lint` and `npm run build` passed. `npm run arch:check` passed with **63 source files, 215 relative edges, 12 modules, 0 cycles**.
- MCP HTTP sessions now have a configurable idle TTL/reaper, authenticated `/healthz` counters and `429` + `Retry-After` admission. `tests/mcp.test.ts` covers over-capacity rejection, authentication and a 1-second idle reaper.
- `agent_read` and `agent_wait` default to compact transport views; `detail: "full"` preserves local snapshot fields. Summary reads omit tool arguments/results. `agent_capabilities` advertises the additive `grok-agent-bridge/2` profile.
- Real fixture read payload: full **1,687 bytes** vs compact **776 bytes**, a **54% reduction**. The synthetic large-tool-event test also asserts at least 40% reduction.
- Benchmark follow-up (same host/build): baseline **1,472 req/s at 10.5ms p95** (was 1,303/11.7), latency/bandwidth within tolerance, 1% loss p99 still ~6.0s and 5% loss p95 still ~10s. The packet-loss tail is transport/client recovery, not a Node event-loop change. Details are in [benchmarks/REPORT.md](benchmarks/REPORT.md).
- At this checkpoint, full serial suite: **398 passed, 1 skipped, 1 failed**; the only failure is the known `managed-install.test.ts` Windows VBScript trampoline test. Excluding it: **376 passed, 1 skipped**.
- Limits: no resumable SSE, outbound relay or cross-process session host was implemented in this slice. The 16-session cap remains; idle TTL and `Retry-After` are the bounded admission improvements. No live provider/TLS/ingress run.

## Session store extraction checkpoint: 2026-11-29

- TDD red: `tests/session-store.test.ts` initially failed because `src/bridge/session-store.ts` did not exist. The test covers atomic save, owner release, restart recovery/pending clearing and malformed-session rejection.
- TDD green: the new `SessionStore` owns owner acquisition/release, the state directory layout, atomic session writes, restart-recovery policy and pending annotation. `BridgeService` now delegates persistence and no longer contains owner-file or temporary-file mechanics. `service.ts` dropped from 1,076 to 986 lines; the store is 136 lines.
- Focused regression: **4 session-store tests + 20 bridge/bridge-MCP tests passed**. `npm run lint` and `npm run arch:check` passed (63 source files, 214 edges, 12 modules, 0 cycles).
- Full serial suite: **394 passed, 1 skipped, 1 failed**; the only failure is the known `managed-install.test.ts` Windows VBScript trampoline test. Excluding it: **372 passed, 1 skipped**.
- Limits: no live provider account or T3 execution was used. The store is still filesystem-local and single-owner; no package extraction or portability claim was made.

## Architecture governance checkpoint: 2026-11-29

- Baseline commit `c3d45b7`; working tree clean at audit start. The audit is in [architecture/AUDIT.md](architecture/AUDIT.md), module ownership in [MODULES.yaml](../MODULES.yaml), dependency evidence in [architecture/DEPENDENCY_GRAPH.md](architecture/DEPENDENCY_GRAPH.md), provenance in [UPSTREAM.yaml](../UPSTREAM.yaml), and decisions in [adr/](adr/).
- `npm run lint` passed both TypeScript checks. `npm run build` passed. `npm run arch:check` passed with **62 source files, 210 relative edges, 12 modules, 62 owned files and 0 cycles**.
- Two real import cycles were removed without changing public commands or configuration: `src/managed/proxy.ts` ↔ `src/managed/runtime.ts`, and `src/connect/connection.ts` ↔ `src/connect/launcher.ts`. The proxy now receives an injected connector; the Connect launcher owns its public launcher type.
- Focused regression run passed **88 tests across 8 files**: managed runtime, Connect OAuth/transport, MCP, application, provider CLI, payload and adapters. It exercised the changed proxy injection and endpoint boundary via existing real daemon/HTTP/fixture paths.
- Full serial Vitest passed **390 tests**, skipped 1, and failed the same environment-specific `managed-install.test.ts` Windows logon trampoline test (no VBScript engine; direct `WScript.Quit 23` returns 1). Excluding that file: **368 passed, 1 skipped**.
- `npm audit --audit-level=moderate` reports **0 vulnerabilities**. `npm pack --dry-run` produced **329 files**, 983,935 bytes packed and 2,541,029 bytes unpacked. The audit-only `yaml` dev dependency validates the registries; it is not a runtime dependency.
- New artifacts: `MODULES.yaml`, `UPSTREAM.yaml`, `CONTEXT.md`, root `AGENTS.md`, `docs/architecture/`, five ADRs, `scripts/check-architecture.mjs`, `npm run arch:check` in CI/check, ten project skills under `.agents/skills/`, and lightweight templates under `templates/`.
- Limits: no npm workspace/package extraction was performed; no packaged-consumer test exists yet; no live Codex/Claude/T3 account was used in this slice. The module-level `t3-integration` ↔ `managed-runtime` shared credential dependency is documented as a Phase 6 extraction item. Third-party skill packs were inspected and existing global equivalents used; they were not vendored into the repository.

## Normalized activity timeline checkpoint: 2026-11-29

- `npm run lint` (strict production and test TypeScript) and `npm run build` passed. `agent_timeline` is now advertised by `agent_capabilities`, uses the existing bounded read budget and `types` filter, and returns normalized `tool_call`, `plan`, `usage`, `notice`, `commands` and `mode` events. ACP, Codex app-server and Claude stream-json forward those events; PTY and T3 do not invent activity.
- Serial full-suite Vitest (`npx vitest run --cache=false --maxWorkers=1`) passed **390 tests**, skipped 1, and failed the same environment-specific `managed-install.test.ts` Windows logon trampoline test. This host has no VBScript engine (`cscript` reports `There is no script engine for file extension ".vbs"`); even direct `WScript.Quit 23` returns 1. Excluding `tests/managed-install.test.ts`, the result is **368 passed, 1 skipped**.
- A real child-process ACP fixture now emits `tool_call`, `plan`, `usage_update`, `available_commands_update`, `current_mode_update` and `notice` before its permission request. The adapter, HTTP/MCP integration test and a built-process acceptance run all observed the normalized order and fields. Tool-call IDs are stable across start/finish, and `agent_read` with `types: ["tool_call"]` returns only that event.
- Built-process acceptance: `node dist/index.js bridge-http <owner.json> 0` ran against a disposable Git repository and the ACP fixture, then `bridge-call` performed `agent_start` → `agent_read` (pending permission) → `agent_timeline` → filtered `agent_read` → `agent_capabilities` → `agent_respond` (deny) → `agent_verify` → `agent_finish`. `agent_capabilities` listed `agent_timeline` and `tool_call`; `agent_timeline` returned `["tool_call","plan","usage","commands","mode","notice"]`; the fixture tool call was `call-1` / `Delete files` / `pending`; verification passed and the session finished. The disposable repository, state and processes were removed afterward.
- Codex app-server command/file-change/MCP-tool/plan normalization and Claude `tool_use`/`tool_result`/usage normalization are covered by transport-level tests. No live authenticated Codex or Claude CLI was used in this checkpoint, so their exact production event shapes remain a separate acceptance gate.
- Limits: Windows host only; no live T3 Code instance, real provider account or hosted Grok Bot run was used. Browser automation is not applicable to this headless MCP/CLI surface; the built HTTP/MCP process run above is the functional evidence.

## T3 spawn and payload-budget checkpoint: 2026-11-29

- `npm run lint` and `npm run build` passed. `npm pack --dry-run` produced the expected 307-file package without installing or publishing it.
- `npm audit --audit-level=moderate` reports **0 vulnerabilities** after the transitive `hono` / `@hono/node-server` update.
- The serial Vitest gate passed **384 tests**, skipped 1, and failed 1 environment-specific test. The failure is `managed-install.test.ts` → "propagates a failed daemon exit through the real Windows logon trampoline": this host has no VBScript engine (`cscript` reports `There is no script engine for file extension ".vbs"`), and even a direct `WScript.Quit 23` returns 1 here. The trampoline code is unchanged by this checkpoint; the Windows 11 VBScript removal is a separate compatibility limit, not evidence that the new T3/payload code failed.
- A built-process acceptance run started `node dist/index.js bridge-http` against a disposable fake T3 MCP server, then called the built `bridge-call` client. `agent_capabilities` reported `routes.t3.available=true`; `agent_t3_projects` returned the exact project; `agent_t3_spawn` returned one `threadId`/`runId` with `mutationState: "submitted"`; a second call with the same `requestId` returned `replayed: true`; the fake T3 server recorded exactly **one** `t3_thread_launch`, with `runtimeMode: "approval-required"` and `workspaceStrategy: {"type":"root"}`. The disposable repository, state and server were removed afterward.
- Limits: Windows host only; no live T3 Code instance, T3 OAuth grant or real provider was used. The fake T3 server proves the bridge contract, not T3's hosted behavior. POSIX modes and macOS/Linux autostart remain code-inspection or CI gates. Browser automation was not applicable to this headless MCP/CLI surface; the process-level HTTP/MCP run above is the functional acceptance evidence.
- The optional T3 Tots fork remains clean and unchanged. No cross-repository PR was opened; the audit's one-fix-per-PR sequence is preserved for a separate contribution pass.

## General ACP and live provider checkpoint: 2026-10-22

- [The connection guide](CLI_CONNECTIONS.md) distinguishes T3's native MCP routing from standalone ACP workers. Official current sources establish maintained Codex/Claude ACP adapters and native Grok Build/OpenCode plus Google's standalone Antigravity server. Historical blanket Antigravity-unavailable statements below are superseded; standalone enrollment remains separate from T3-managed access.
- Grok Bot initiated five isolated T3 threads through its native connector. Independent transcript reads confirmed two exact sentinel replies in the same Codex and Antigravity threads. Claude returned native login-required, Grok Build HTTP 402 balance-exhausted, and OpenCode HTTP 401. All five test worktrees were unchanged. No authentication/quota failure was retried or concealed by account, model, budget, or permission changes.
- Installed maintained adapters in a separate per-user directory: Codex ACP 2.2.2 and Claude ACP 0.94.0. Both passed actual ACP v1 initialization; only Codex passed two actual generic-worker turns. Grok Build 1.0.62 passed initialize/native cached authentication/session creation; inference was blocked as detailed in the guide. No private T3 provider credentials were copied.
- The installed bridge was upgraded with no managed sessions. One-time `provider add` saved both ACP launchers while stopped, then the daemon restarted and discovered the saved configurations with `authentication:"not_checked"`. Through the installed authenticated MCP server, Codex ACP passed two sentinel turns and preserved its worktree. A validation error in the probe's initial wait arguments was corrected by reconciling the original session, without another launch. The probe was cancelled cleanly; this did not bypass the normal verification/finish gate.
- Independent QA passed 60 focused protocol/authentication/process tests and 29 enrollment/bridge tests; real disposable-home enrollment preserved literal arguments, issued initialization only, and skipped the probe for identical input. Stdio process tests verify owned Windows descendant teardown and pipe cleanup, not a universal native-cancellation acknowledgment or POSIX certification.
- Final local gate: strict production/test TypeScript and build passed; `npx vitest run --cache=false --maxWorkers=1` passed **270 tests across 24 files** after the discovery redaction regression was added.
- A separate owner-approved Grok Bot bootstrap action created/amended an “Initial commit” checkpoint and renamed the active branch to main while implementation was in progress. Inspection confirmed prior history remained as its parent and concurrent edits were preserved; this session did not reset or rewrite that history. Bot instructions now explicitly distinguish null project repository metadata from an absent Git repository.
- TestSprite CLI 0.14.0/authentication were available, but its project inventory has no target for this stdio CLI/MCP package. No hosted frontend/public backend exposing this implementation exists, so no meaningful TestSprite run was dispatched. Local fixture/native evidence is not hosted TestSprite acceptance. Provider account failures, independent Claude/Grok/OpenCode task access, standalone Antigravity enrollment, physical reboot, and mobile-triggered operation remain qualified separately.

## Distribution checkpoint: 2026-10-22

- `npm run lint` passed both TypeScript checks. `npm pack --pack-destination build/releases --json` built the optional CLI package successfully; its 215 entries matched the package allowlist and included the native T3 guides and runtime lock. No runtime behavior changed, so the historical runtime test counts below were not rerun for this documentation/build change. The applicable TestSprite instructions exempt docs/build-config changes.
- `npm run pack:onboarding` produced a documentation-only archive and SHA-256 sidecar. Fresh extraction found exactly five expected files, all five relative Markdown links resolved, the manifest had no scripts/dependencies and was private, and checks found no owner endpoint or home path. Independent QA reproduced these results in a separate disposable directory and found no concrete blockers.
- Both downloads are local build artifacts, not an npm release or marketplace plugin. No public upload or registry publication occurred. The onboarding kit needs no installation; the optional CLI package has its own runtime and setup requirements.

## Native Grok Bot connector checkpoint: 2026-10-22

- The owner's public T3 endpoint returned HTTP 200 protected-resource metadata with a matching `/mcp` resource and authorization server. The endpoint is deliberately omitted from distributed documentation.
- Through the installed Grok Bot UI, the Coding Agent Supervisor created a native `t3-connect` Remote HTTPS connector and presented an OAuth authorization card. The owner then reported that it worked. This is owner-reported authorization/connection success, not an independently captured new-thread/continuation or coding acceptance run.
- The [native quickstart](T3_CONNECT_QUICKSTART.md) now takes precedence over historical statements below that only local-terminal handoff was established. It includes explicit read-only discovery and isolated new-thread/continuation acceptance prompts. The optional bridge's OAuth enrollment remains a separate flow.
- Grok Bot's cloud connector does not require its desktop window to stay open. The coding host, T3 backend, Connect tunnel, and selected native providers must remain available. Windows background T3 service support, reboot persistence, mobile-triggered coding, and behavior across host sleep remain separate acceptance limits.

## Local desktop discovery checkpoint: 2026-10-22

- The owner selected supervision on this computer first. Mesh remains optional and uninstalled; no remote execution, SSH enrollment, or shared OpenCode configuration changes were made.
- `npm run lint`, serial Vitest, and build passed: **241 tests across 20 files**. Independent QA closed the Windows casing and ambiguous-launch findings, with **7 launcher tests and 20 adversarial checks passed**.
- The standard managed installation was upgraded while no coding sessions were active. Existing client registrations and scheduled startup were preserved. The installed module automatically discovered T3 Desktop from its public launcher data and successfully ran the supported `connect status --json` command through the discovered native prefix. No manual executable path or copied native credential was needed.
- Final `doctor`: healthy daemon, credential OK, launcher present, PTY available, scheduled-task startup, and no startup error. Host setup reported authenticated and linked; this does **not** establish live bot OAuth approval, Grok Bot UI handoff, or reboot acceptance. Those gates remain open.

## Supervision and Connect checkpoint: 2026-10-22

- Final gate: `npm run lint`, `npm exec -- vitest run --cache=false --maxWorkers=1`, and `npm run build` passed: **234 tests across 19 files**. The default parallel headless run encountered a native Windows ConPTY worker crash; the serial full suite and a separate console-backed PTY run passed. Parallel headless native-PTY stability remains a limitation.
- Independent reviewers reproduced crash-recovery scope collisions, alternate request/task identity bypasses, direct resume bypass, human-question escalation bypass, post-verification shutdown writes, unknown native ownership release, pre-send rejection poisoning, stale request races, and startup/cancellation races. All identified paths were repaired. The final reviewer-authored disposable fixtures were rerun after the last fixes: **6/6 passed**. This is distinct from a fresh reviewer approval of the final commit.
- Retained crash regressions terminate actual child processes immediately after fixture native start/continuation submission. Fresh request IDs, alias task keys, direct resume and follow-up cannot replay the retained uncertain session. Unknown shutdown retains durable native/worktree ownership and cannot become ordinary cancelled monitoring.
- Connect tests use real MCP SDK initialization/OAuth processing against disposable mapped servers, actual stdio child processes, and a temporary real CurrentUser Windows DPAPI store. They cover endpoint binding, PKCE/state/issuer, malformed callbacks, expiry/401, child environment versus argv, redaction, custom-home enrollment preservation and configuration rollback. They do not prove public T3 Connect authorization.
- The installed T3 CLI's supported `connect status --json` reported desired/authenticated/linked true, revoked false, and relay client available. This is saved host setup, not live reachability or bot enrollment. `t3-connect status` on the bridge reports that no bot endpoint is enrolled. No T3 private signing or credential files were copied.
- The feature was fast-forwarded into the primary checkout and installed at the standard per-user home using `setup --repository <primary-checkout> --no-clients --no-autostart`. Existing client registrations and scheduled startup were preserved. The retained previous release exists, and the updated installed job description includes dispatch/wait/monitor and human-only boundaries.
- Actual installed stdio acceptance exposed **14 tools**, including `agent_dispatch`, `agent_monitor`, and `agent_wait`. With no active sessions, the daemon was stopped and restarted through its authenticated control API; the **same client** called `agent_monitor` successfully afterward. The credential file's size/modification time was unchanged across restart. Client close left the daemon healthy. Final `doctor`: healthy, credential OK, launcher present, scheduled-task autostart, no startup error.
- Grok Bot desktop handoff, live public MCP OAuth approval, a physical reboot/sign-in cycle, and installed Claude control-protocol compatibility remain unverified. The caller must remain active to supervise; there is no hidden Grok reasoning process. Antigravity has no built-in supported worker control API. No account-policy immunity or universal human-approval replacement is claimed.
- [Hona/mesh was researched](research/MESH.md) as an optional remote transport companion; it was not installed or enrolled. TestSprite has no matching browser/public-backend target for this CLI/MCP package; no hosted certification is claimed.

## Managed installation checkpoint: 2026-10-22

- `npm run check`: strict production/test TypeScript checks, **114 tests across 11 files**, and build passed.
- Independent senior QA reproduced missing-receipt owner bypass and rollback-release deletion, then confirmed both fixes. The final startup-race regression passed independently. Real Windows Script Host testing verifies that daemon exit code 23 reaches the trampoline caller; Windows ACL checks verify owner/SYSTEM access.
- Actual default installation at `%LOCALAPPDATA%/GrokAgentBridge` succeeded. Codex, Claude Code and OpenCode have persisted local MCP registrations; existing matching entries were preserved on repeat setup. Provider authentication and hosted model execution remain separate checks.
- A repeat upgrade retained its previous release on disk. The installed artifact and production dependencies are outside the source checkout. The user PATH entry is persisted.
- The actual scheduled task was invoked after stopping the installed daemon. A new authenticated daemon instance became healthy; its DPAPI credential was unchanged and `agent_discover` succeeded without manual endpoint or token configuration. This verifies task activation, **not a physical reboot or sign-out/sign-in cycle**.
- An actual installed stdio client discovered all 11 tools, successfully called `agent_sessions`, survived a daemon stop/start, and called it again through the same proxy connection. Closing the client left the daemon healthy.
- Grok Bot's own local-execution policy and UI handoff remain unverified. Antigravity still has no built-in control adapter. No universal-provider, OS-sandbox, Linux/macOS autostart or TestSprite certification is claimed.

## Portable bridge checkpoint: 2026-10-20

The portable `bridge-*` commands use Grok Bot or another MCP client as the reasoning supervisor and require no xAI API key. This checkpoint is separate from the legacy autonomous supervisor evidence below.

- `npm run check`: strict production/test TypeScript checks, **76 tests across 9 files**, and build passed.
- Compiled stdio child-process smoke: 11 bridge tools exposed, including start/attach; discovery succeeded.
- Real local Streamable HTTP and legacy SSE integration: discovery, exact-model rejection, idempotent start, permission response, completed-turn review, verifier environment secret redaction, and verification-gated finish passed.
- Independent QA reproduced and confirmed fixes for terminal-state races, dangling Windows junction scope escape, outside-worktree native file approvals, cancellation, restart continuation, import aliases, secret redaction, wrapper request timeouts and T3 question-arrival races. A real 31-second HTTP verification call passed after the timeout fix.
- Live Codex `gpt-6.1-sol`: exact model selection and native resume succeeded. Full bridge MCP workflow created `proof.txt` containing `BRIDGE_LIVE_OK` in an isolated disposable worktree, approved the exact scoped edit, ran an independent file-content verifier, handled `BRIDGE_FOLLOWUP_OK`, and finished with the source checkout unchanged.
- Live OpenCode ACP `openai/gpt-6.1-sol`: selected the model and returned `OPENCODE_BRIDGE_READY`.
- Live T3 authenticated MCP: launched Codex `gpt-6.1-sol` in an explicit isolated worktree; received `T3_BRIDGE_READY`; enrolled/imported that same native thread, continued it and received `T3_BRIDGE_IMPORTED`; verified and finished. The probe used a short-lived token scoped to orchestration read/operate. This proves session control, not implementation of a coding feature. Native thread: `mcp:eca27ac4-3197-43af-9805-021938808c0a`.
- Native Claude transport returned `Not logged in`; live Claude task execution remains blocked by authentication.
- Grok Bot desktop handoff and Antigravity worker control remain **unverified/unavailable**, respectively. No claim of universal application certification, a Grok Bot-driven run, OS sandboxing or TestSprite acceptance is made. See [bridge setup and limits](BRIDGE.md).

## Historical autonomous checkpoint: 2026-10-19

Local evidence: Windows, Node 24.13.1, npm 11.8.0, 2026-10-19. The initial repository was a scaffold with no tests. Implementation used a linked development worktree, feature-scoped commits and independent senior QA checkpoints.

## Executed local checks

- npm run check: production/test strict TypeScript checks, 50 Vitest tests across five files and compiled build.
- npm audit --audit-level=moderate: zero reported vulnerabilities after updating vulnerable scaffold test dependencies.
- npm pack --dry-run: compiled entrypoint/declarations, examples, docs and license; no credential files or test state.
- Compiled CLI help and a real stdio MCP client smoke test passed; permission_evaluate returned blocked for a destructive command.
- Real loopback MCP requests negotiate 2025-06-18 and 2024-11-05. Tools work over Streamable HTTP and authenticated legacy SSE; cancellation reaches the active task signal.
- Negative tests reject wrong credentials, hostile Origin/Host, malformed JSON and invalid arguments. Malformed initialize requests release their session slots.
- A real ACP fixture process initializes, creates a session, requests permission, receives denial, streams output and completes. Application integration creates a real worktree, runs a real verifier process and preserves dirty source files.
- Native node-pty runs on Windows and stops at an approval-shaped terminal prompt.
- Safety/memory tests cover exact argv decisions, split bearer tokens, multiline PEM, overflow suppression, configured secrets including JSON escaping, byte bounds and cold lookup validation.
- Loop/cleanup tests cover failed verification despite model approval, unchanged repairs, hung waits/close, whitespace filenames, more than 200 untracked files and framed content fingerprints.
- Adapter/AST/DAG tests cover malformed ACP results, stale Codex turns, correlation/disconnects, bounded queues, exact response shapes, changed object methods and dependency failures.

## QA repairs

Independent reviewers reproduced redaction bypasses, cleanup hangs, flattened argv checks, incomplete or ambiguous content fingerprints, AST symbol collisions, malformed ACP crashes, stale Codex completion, cancellation loss, provider error leakage and malformed-session exhaustion. Repairs have regression coverage.

## Remaining boundaries

- Live Grok: XAI_API_KEY was absent. Responses behavior is fixture-tested; no live inference or model-quality claim. Supply a local key and run one bounded real milestone to complete this gate.
- Real providers: Claude Code, Devin, Kiro, OpenCode and Codex coding runs were not certified. ACP subprocess proof uses a fixture. T3 contracts/discovery were inspected; no new top-level worker thread was launched for testing.
- T3 runtime approvals: unavailable through pending-question MCP; these fail explicitly.
- ACP elicitation and PTY approvals: autonomous acceptance is refused; use an appropriate structured contract or genuine human consent flow.
- Hosted CI/Linux: workflow is included; no hosted run or Linux result has been observed.
- TestSprite: CLI/auth preflight succeeded, but no matching project exists. This local CLI/MCP package has neither a browser UI nor a public backend target for the available runner. No TestSprite PASS is claimed; unrelated projects were untouched.
- OS containment: worktree boundaries/requested provider sandboxes do not prove native process-tree, filesystem, home-directory credential or network isolation.
- Recovery/retention: persisted inspection records are not automatic replay. Cross-process leases, crash recovery, tamper-resistant audit storage, quotas and scheduled cleanup remain outside this implementation.

Local PASS does not certify a production replacement for every human approval surface.

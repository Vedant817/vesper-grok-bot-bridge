# PR 1 review and corrections

Reviewed baseline: `origin/main...bb052d2` (the full integration branch, not just its final CI commit). Remediation is on the same PR branch. The review covered changed production modules and their callers/tests, installation and CI harnesses, architecture enforcement, distribution claims and copied-skill provenance. Independent reviewers inspected the adapter/transport, session/T3/payload, and installation/governance slices; the primary agent reproduced findings and completed integration after two implementation workers reached their service usage limit.

## Findings addressed

| Priority | Finding | Correction and regression evidence |
| --- | --- | --- |
| P1 | ACP display titles hid structured command/file targets from permission classification. | Preserve raw tool-call and v2 command-subject evidence; missing/unknown scope remains blocked. Benign-title `.env` and destructive command tests exercise the deny policy. |
| P1 | A T3 launch could confirm the wrong project or omit model selection while being reported as exact. | Require returned project/provider/model confirmation before completing a receipt; mismatch invokes interruption and refuses acceptance. |
| P1 | Failed mismatch interruption was reported as successful shutdown, inviting replacement work. | Persist known thread identity as uncertain before interruption; failure remains non-replayable across restart and does not claim shutdown. |
| P1 | T3 receipt eviction forgot request IDs and could duplicate a still-running launch. | Refuse new launches at capacity while preserving existing replay identities; a 500-receipt test confirms no extra launch. |
| P1 | T3 completion summaries clipped owner secrets before redaction. | External review follow-up passes the owner redactor through bridge and legacy T3 workers; three failing-then-passing synthetic tests cover item, nested and fallback summary budgets. |
| P1 | Discovery, T3 error text and adapter timeline truncation could split an opaque owner secret before redaction. | Redact complete metadata before clipping. The application passes its redactor into native adapters; permission-policy evidence remains raw until classification. Synthetic long-secret tests cover the clipping boundary. |
| P1 | Reconstructed workers after `agent_resume` missed the owner redactor. | Pass the same redactor used by start/attach into resume creation. A restart/resume regression first reproduced the clipped secret prefix, then passed after the fix. |
| P1 | The legacy T3 worker could accept missing project confirmation when launch omitted the optional project field. | Require project evidence from launch or the subsequent workspace-bound thread read; missing or contradictory evidence interrupts the launched thread. |
| P2 | UTF-8/JSON-escaped oversized events could yield empty pages without an advancing cursor. | Clip by serialized byte size using code-point boundaries. Unicode, emoji, newline and escaped punctuation tests verify progress and the byte budget. |
| P2 | Events just below the byte limit could still exceed it with array delimiters and stall paging. | Include the two-byte array overhead in the clipping decision. Exact 998/999/1000-byte events exercise the 1000-byte page boundary. |
| P2 | ACP v2 buffered text did not use the configured adapter redactor at flush. | Redact final assembled messages, preserving split-secret detection and whole-message replacement semantics. Host/service streaming redaction remains in place. |
| P2 | Legacy SSE ignored the configured session budget and could bypass HTTP admission. | Share one live-session count across both transports, reserve before connect, release on close/failure, and return 429 with Retry-After. Real HTTP/SSE tests cover both connection orders and released capacity. |
| P2 | Codex file-change activity reported zero changes when metadata was not yet available. | Omit the count until changes are known; cached metadata is redacted before use. A regression distinguishes an unknown count from reported change metadata. |
| P2 | An ACP v2 initial idle snapshot could complete an unacknowledged prompt. | Require observed foreground activity before idle completion; early idle cannot authorize another prompt. |
| P2 | Whole-message and tool-call upserts duplicated drafts or lost omitted metadata. | Buffer bounded v2 text by message ID until foreground completion and merge optional tool fields. V1 text streaming is unchanged; tool/plan activity still streams. |
| P2 | ACP v2 resume could send a new instruction over running or pending native work. | Capture pre-response resume state and requests; refuse new prompts unless idle is confirmed with no pending native input. |
| P2 | A v1 worker could silently accept a v2 handshake. | Require the selected protocol version exactly, matching discovery behavior; test refuses upgrade before session creation. |
| P2 | T3 validation used a clipped, first-200-project presentation list. | Validate against the complete catalog with exact usable IDs; long identifiers are never fabricated by clipping. |
| P2 | Oversized T3 result fields poisoned the durable receipt store for the next startup. | Validate fields against persistence bounds before marking complete; malformed results leave readable uncertain receipts. |
| P2 | Architecture checks discarded outside-source imports and missed runtime-evidence/dynamic-import boundaries. | Parse TypeScript import/export syntax, reject non-source relative imports before graph filtering, and enforce runtime-evidence direction. Disposable positive/negative fixtures exercise these checks. |
| P2 | Windows startup depended on an optional VBScript engine absent on the local host. | Use an explicit JScript WSF container; keep real exit-code/Unicode tests and ownership-aware legacy migration tests. See [ADR-0008](adr/0008-windows-script-host-startup.md). |
| P2 | Copied development skills lacked preserved license notices and registry entries. | Verify MIT licenses at all three pinned source revisions, retain [upstream notices](../.agents/skills/THIRD_PARTY_NOTICES.md), and register the copied packs in `UPSTREAM.yaml`. |

## Verification and scope

Red/green tests reproduced the permission, metadata, idle-state, version, selection, deduplication and byte-pagination failures. Separate disposable fault probes confirmed persistence failures do not replay T3 launches. Physical startup was not registered or tested by reboot; scheduler migration tests use a mocked scheduler and a temporary Startup directory. The WSF test executes the real script host and child process without changing OS features.

Exact final counts and hosted commit results are recorded in [verification history](VERIFICATION.md) and the PR. Earlier green CI on `bb052d2` is the baseline, not evidence for later remediation commits. A successful source merge does not update the already published npm package, enroll accounts or alter an installed bridge.

## Review suggestions verified without a behavior change

- ACP v2 prompt acceptance is not completion. Releasing a silent accepted turn on a timer could overlap uncertain native work. The bridge exposes stalled-session warnings and explicit cancellation; cancellation closes an unresponsive native connection after its bounded grace period. A fake-clock regression advances ten minutes after acceptance, refuses a second prompt and confirms cancellation is sent once.
- Claude messages arrive through JSON-parsing transports. BigInt and cyclic objects cannot arrive through JSON. Both stdio and socket transports catch handler exceptions and close the connection. Real stdio regressions force redaction failure in assistant and user tool metadata and verify closure with no raw fallback. Returning the raw block after redaction failure would disclose the data the redactor was meant to suppress.
- Event-page `truncated` means the requested cursor predates retained history. `hasMore`/`nextCursor` describe forward pagination. A contract test covers a missing retained prefix and normal paging; inverting `truncated` would change that established meaning.
- ACP v2 uses `session: {}` to advertise baseline session methods, including resume; it has no v1 `loadSession` switch. This was rechecked against the [v2 capability specification](https://agentclientprotocol.com/protocol/v2/initialization#agent-capabilities). Existing tests exercise confirmed idle resume; clearing the `resuming` flag does not clear the stored `resumeState`. A new malformed-acceptance test confirms a throw inside `.then()` reaches the chained `.catch()`.
- T3 summary budgeting reserves the maximum footer width using the total count, but the actual footer uses the computed omitted count. The large-summary regression now checks that exact count. Service event bounds remain necessary for every Worker implementation; clipping an already bounded string to the same limit is idempotent.
- Exact T3 receipt identities remain in the protected owner-local journal so restart deduplication cannot be corrupted by redaction. Receipts contain no task, credential or provider error fields. Do not put credentials in identifiers. Host-facing error/presentation text is redacted separately.
- PID liveness checks are supported on Windows; the real Windows store test refuses a second live owner. An unverifiable PID is conservatively treated as live. A crash in the acquisition guard window remains the documented fail-closed case with owner recovery in [bridge operations](BRIDGE.md); automatic deletion cannot distinguish a crashed process from one paused before writing its identity.
- Managed proxy connection acquisition precedes its `try/finally`. If acquisition rejects, execution never enters that `try`, so the `finally` cannot dereference an uninitialized connection. Existing validation errors keep their current schema/argument error contract; changing them to new runtime codes is not required to repair a demonstrated defect.

## Remaining acceptance boundaries

- Live hosted-bot OAuth UIs and real provider turns require owner accounts and native approval; fixtures do not certify them.
- Physical Windows reboot/sign-in, macOS and active worker survival through bridge restart remain separate acceptance work. Windows Script Host/JScript still must be allowed by owner policy.
- The runtime remains single-owner. Worktrees, redaction and payload bounds do not provide an OS sandbox or multi-tenant security boundary.
- Durable T3 receipt capacity now fails closed. Owner-managed archival requires reconciling old tasks; there is no automatic deletion/pruning command.
- Third-party skill guidance was reviewed for provenance and repository boundaries, not executed indiscriminately or rewritten line by line. Dynamic imports with computed runtime specifiers cannot be statically resolved by the architecture check.
- Repository naming is awaiting the owner's selection; no package binary/config rename is part of these correctness fixes.

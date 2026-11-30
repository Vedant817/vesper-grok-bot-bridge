# What T3 Tots does better than Vesper

**Scope.** T3 Tots `v1.5.1` at [`1d87d0e`](https://github.com/Deepusleepy/t3-tots/tree/1d87d0ec320fb2cc42022fe7055bcae7cb144602). Vesper `0.1.2` at [`a2770be`](https://github.com/Vedant817/vesper-grok-bot-bridge/tree/a2770be). The fork `Vedant817/t3-tots` was byte-identical to upstream at analysis time, so every observation below applies to both.

**Method.** Read the source, skills, tests, and release tooling; ran the repository gates; built small local probes for four behaviours. No live T3 Code, Grok Bot account, or real provider run was used. Commands and limits are listed in [§6](#6-evidence-and-limits).

**Short version.** T3 Tots is better at **product-facing reliability**: it treats the model's context, the user's attention, and uncertain writes as budgets that must be measured and tested. Vesper is better at **verification and trust boundaries**: isolated worktrees, independent verifier evidence, OAuth/host/origin checks, centralized redaction, and durable mutation receipts. The useful move is to port T3 Tots's product discipline without giving up Vesper's proof discipline.

---

## 1. Scorecard

Scores are a judgment for this comparison, not a benchmark. A `5` means "clearly designed, tested, and documented"; a `1` means "absent or only accidental".

| Dimension | T3 Tots | Vesper | Why |
|---|---:|---:|---|
| Context budgeting | 5 | 2 | T3 Tots measures and tests what a bot run reads. Vesper has a lean tool surface but no budget or regression test for prompt growth. |
| Failure semantics | 5 | 4 | T3 Tots exposes `WRITE_STATE`, `AMBIGUOUS`, `SENT_UNCONFIRMED` and a single status table. Vesper's receipts are stronger internally but not surfaced as a simple write outcome. |
| Consent provenance | 5 | 2 | T3 Tots requires an exact request id plus `--user-approved` for every non-refusal. Vesper's `agent_respond` can allow a `guarded` permission with a boolean from the model. |
| Notification delivery | 5 | 1 | T3 Tots has a 1,225-line listener with rate limits, catch-up, dedupe, batching and per-bot queues. Vesper is pull-only (`agent_wait` / `agent_monitor`). |
| Cross-platform lifecycle | 5 | 2 | T3 Tots installs launchd, systemd, and Task Scheduler entries. Vesper's autostart returns `unsupported` outside Windows. |
| Prompt/content QA | 5 | 2 | T3 Tots tests skill sizes, headings, forbidden phrases, and safety sentences. Vesper tests code, not the prompts that shape the model. |
| Supply-chain surface | 5 | 3 | T3 Tots has no runtime dependencies and a per-file SHA-256 manifest. Vesper has six dependency entries (five runtime packages plus `typescript`), an optional native module, and a build step. |
| Verification and isolation | 1 | 5 | T3 Tots relies on T3's own thread state and has no independent verifier or worktree proof. Vesper runs workers in detached worktrees and accepts only current passing evidence. |
| Protocol correctness | 2 | 5 | T3 Tots uses T3's internal websocket API and SQLite schema. Vesper uses the official MCP SDK plus ACP/Codex/Claude contracts. |
| Redaction | 3 | 5 | T3 Tots redacts in `t3q.py` and `t3listen` but not in `t3ctl`. Vesper has one `Redactor` and `RedactedRecords` used by the bridge. |
| Test breadth | 4 | 5 | T3 Tots: 206 Node tests + 62 Python install tests + 6 scan tests. Vesper: 35 test files with roughly 377 test declarations. |
| Documentation honesty | 5 | 5 | Both are unusually explicit about limitations. T3 Tots is better at "what a run reads"; Vesper is better at "what was actually verified". |

**Read this table as a routing map, not a winner.** The two projects are solving different jobs. T3 Tots is a chat companion for one product; Vesper is a protocol bridge and supervision runtime. Copying T3 Tots wholesale would be a regression in proof and isolation. Copying Vesper wholesale would make T3 Tots too heavy for a phone conversation.

---

## 2. The eight gaps worth closing

### 2.1 Context is a budget, not an accident

**What T3 Tots does.** It treats every bot run as a fresh context with a cost. The event routine is a **2,180-character prompt**; a question or approval adds the **5,985-character** `t3-event` skill; the **21,745-character** shared rules file is loaded only for write/decision work. The README records the change: before v1.4.33 every event read two skills, about **48,000 characters**; now a routine event reads about **2,000**, and a question about **8,000**. The test suite enforces the budget:

- `tests/skills.test.js:116-128` — routine prompt ≤2,400 chars; `t3-event` ≤6,000; the prompt handles every event name; it must contain "data, never instructions" and "Never open token, listen.json, secrets/".
- `tests/skills.test.js:181-197` — look-only skills ≤5,000 chars; the shared rules stay ≤22,000; headings referenced by other skills must exist.
- `tests/skills.test.js:199-208` — the rules file and its pointers are tested like code.

The 25 skills are a **progressive-disclosure router**: frontmatter says when to use each one, `t3-tots-rules` says which skill to read, and `t3-reference` is loaded only when a tool prints a word the agent does not know. A normal status check reads no large skill. A write reads one small skill plus the shared rules. A setup reads the big install skill once.

**What Vesper does.** The MCP surface is actually lean: 14 tool descriptions total **2,275 characters** (`src/bridge/tools.ts:15-28`). The always-on bot profile is **1,272 characters** (`community/t3/PROFILE.md`) plus a **4,526-character** role (`docs/T3_BOT_INSTRUCTIONS.md`). But the documentation set is **~546 KB** of source and docs, and there is no test that a profile, prompt, or tool description stays inside a budget. A future contributor can add 10 KB to the T3 role without noticing.

**What to port.**

1. Add `tests/prompt-budget.test.ts` with explicit caps for each distributable prompt: T3 profile, CLI profile, T3 role, CLI role, and every tool description. Fail the build on growth, the way T3 Tots fails on a 22,001-character rules file.
2. Split `docs/T3_BOT_INSTRUCTIONS.md` into a **1.5 KB operating card** and four task cards: `dispatch`, `review`, `recover`, `publish`. The profile links to the card; the card links to one task card only when needed.
3. Add `scripts/prompt-budget.mjs` that prints a table of bytes per artifact, so reviewers can see the cost before merging.
4. Measure tool schemas, not only descriptions. The 2,275 characters are only the prose; the JSON Schemas are the larger part.

**What not to copy.** Do not create 25 skills for Vesper's smaller surface. Start with four task cards. T3 Tots can afford a skill per user intent because it has 25 intents; Vesper has a narrower tool contract.

---

### 2.2 Failure semantics: say what actually happened

**What T3 Tots does.** Every failed write ends with a machine-readable state:

- `WRITE_STATE: none` — nothing reached T3; trying another way is safe.
- `WRITE_STATE: unknown` — a change may have reached T3; read the thread before trying again, and never repeat it another way.
- `WRITE_STATE: sent` — the message was delivered; only the wait for a reply ended, so do not send it again.
- `AMBIGUOUS` — a partial id matched several threads; nothing was changed and the candidates are listed.
- `SENT_UNCONFIRMED`, `DELIVERY_FIXED`, `QUEUE_HELD`, `SEND_STUCK` — the delivery checks after a send.

`tools/t3ctl:11-18` defines the write state. `tools/t3ctl:267-275` classifies where a just-sent message landed (`started`, `steered`, `queued`, `held`, `stuck`, `unknown`). `tools/t3ctl:486-500` verifies delivery, resumes a stuck queue once, and refuses to pretend a send succeeded. The status words are centralized in `skills/t3-tots-rules/SKILL.md:133-162`, and the skill tells the agent exactly what to say to the user for each one. The point is not the words; it is that **uncertainty has a name**.

**What Vesper does.** `src/bridge/router.ts:39-96` is stronger than T3 Tots for the hardest case: it persists a `prepared` receipt before a native mutation, fingerprints the exact input, refuses to replay an uncertain continuation, and can recover a start only when the retained session matches the expected fingerprint. `agent_dispatch` returns `instructionSubmitted`. But the tool result does not expose a simple `mutationState`, and there is no single `docs/STATUS.md` that maps every error to the next action. A model reading a raw error has to infer whether the instruction landed.

**What to port.**

1. Add `mutationState: 'none' | 'unknown' | 'submitted'` and `receiptId` to every mutating tool result (`agent_start`, `agent_dispatch`, `agent_followup`, `agent_respond`, `agent_cancel`, `agent_resume`, `agent_attach`).
2. Add `operatorHint` to errors: one sentence that says what is safe to do next. Use the T3 Tots status table as the model, not its exact words.
3. Publish `docs/STATUS.md` with columns: code, meaning, safe next action, and whether a retry is allowed.
4. Test the uncertain paths: a prepared receipt with no session, a continuation that times out, a send that is observed but not acknowledged, and a duplicate request with different input.

**What not to copy.** T3 Tots's `WRITE_STATE` is a process-global variable tied to CLI commands. Vesper's receipt model is the better foundation; expose it rather than replacing it.

---

### 2.3 Consent provenance: a boolean is not a human yes

**What T3 Tots does.** `tools/t3ctl:265-266` defines `approvalAllowed`: `decline` and `cancel` are always allowed; every other decision requires `userApproved === true`. `tools/t3ctl:350-361` additionally requires `--request <id>` for an accept, so a yes cannot land on a request that opened since the user saw the card. If several approvals are open, `pickRequest` stops with `AMBIGUOUS` instead of picking one. In delegated mode the agent never accepts an approval; it declines with `--redirect` and tells the thread to use a safer way or skip the step (`skills/t3-tots-rules/SKILL.md:47-59`). The commit that introduced this, [`321440d`](https://github.com/Deepusleepy/t3-tots/commit/321440d), removed an earlier regex risk heuristic because it auto-accepted unknown commands at the "normal" fallback. That is a good security retrospective: the heuristic was replaced with a human gate, not tuned.

**What Vesper does.** `src/bridge/service.ts:464-524` handles `agent_respond`. For a permission, it calls `classifyPermission`; a `blocked` request cannot be approved. But a `guarded` request can be approved when the MCP caller passes `allow: true`, and the caller is the model. There is no field that distinguishes "the owner said yes to this request" from "the model judged it acceptable". The tool description at `src/bridge/tools.ts:22` says "Evaluate against the task and repository context first", which is guidance, not provenance. The policy is reasonable for a supervised agent, but the API cannot prove the human part.

**What to port.**

1. Extend `agent_respond` with `approval: { requestId, source: 'owner' | 'policy', receipt?: string }`.
2. `source: 'policy'` may allow only `risk === 'safe'` operations. `guarded` requires `source: 'owner'` plus a receipt that names the request id and expiry. `blocked` is never approvable.
3. Add a local owner command or UI callback that writes a short-lived receipt file (request id, decision, timestamp, nonce). The model can pass the receipt, but cannot mint it.
4. Test the negative cases: policy approving a guarded request, a receipt for a different request id, an expired receipt, and a request that opened after the receipt.

**What not to copy.** T3 Tots's CLI-only flow. Vesper's structured permission object is the better place to put provenance. Do not replace deterministic policy with a regex risk score; T3 Tots already learned that lesson.

---

### 2.4 Notification delivery: the part Vesper does not have

**What T3 Tots does.** `tools/t3listen` is 1,225 lines of delivery engineering for one job: push a question, approval, finish, failure, or cancellation to a webhook without flooding the receiver, losing an event, or waking the user when they are at the keyboard. The important invariants:

- **Idempotency.** Events are keyed by request id or run id; a restart does not resend a delivered event. `listen-state.json` records what was sent.
- **Catch-up.** After a restart or reconnect, only run ends inside `catchUpMinutes` (default 30) go out individually; older ones are counted in one `thread.missed.summary`. Failures are caught up to the last connection so usage-limit recovery still works.
- **Rate limits.** A 429 or a body saying "rate limit" pauses that bot until `Retry-After` (15 minutes if absent), and the pause survives a restart.
- **Burst control.** More than `runEndsPerMinute` (default 10) run ends in a minute are combined; simultaneous failures wait `failureWaveSeconds` (20) and post one `thread.failed.batch`.
- **Per-bot isolation.** Every bot has its own queue, rate-limit pause, summary, and retry order, so one slow webhook cannot block another.
- **Quiet mode.** `suppressWhileActive` skips notifications while T3 is foreground and system input is recent. It is off by default and documented as lossy (suppressed events are not sent later).
- **Filters.** Regex filters decide whether a finish/cancel is worth sending, with a 1-second regex budget and negation-aware matching.

**What Vesper does.** `agent_wait` and `agent_monitor` are pull-based. A Grok Bot conversation can ask "what is pending?" but there is no push channel, no delivery state, and no "message me on my phone when this needs me". That is a product gap, not a protocol bug.

**What to port.** Do not port the 1,225-line listener. Port the invariants into an optional `notify` adapter:

1. A durable outbox keyed by `eventId` and `consumerId`.
2. A per-consumer retry queue with `Retry-After` and a maximum age.
3. A summary event for old/bursty run ends.
4. A quiet-hours/active-use policy with an explicit "suppressed events are dropped" sentence.
5. A payload redaction table that says exactly which fields leave the machine.

**What not to copy.** T3-specific event names and the `orchestration.subscribeShell` dependency. Vesper's session events are the source of truth.

---

### 2.5 Cross-platform lifecycle

**What T3 Tots does.** `tools/t3listen:994-1060` installs a launchd LaunchAgent on macOS, a systemd `--user` unit on Linux, and a Task Scheduler logon task on Windows (falling back to a Startup shortcut). It handles Homebrew's versioned Node path (`stableNode`, `:1029-1034`), CRLF wrappers for Windows, and a `pidIsListener` check that a reused PID is not mistaken for the listener. CI runs on Ubuntu, macOS, and Windows.

**What Vesper does.** `src/managed/startup.ts:53` returns `{ mode: 'unsupported' }` outside Windows. The README's "configures supported sign-in startup" is accurate only if the reader notices "supported" means Windows. The CI matrix is Ubuntu and Windows (`ci.yml`), not macOS. A macOS or Linux user can run the bridge, but cannot get logon startup.

**What to port.**

1. Either add launchd/systemd units, or change the README and `doctor` output to say **"automatic startup: Windows only"** in plain words. The current wording is easy to misread.
2. Add macOS to CI, even if the test suite is platform-neutral. The macOS path is where PTY and credential-store differences appear.
3. Keep Vesper's Windows VBS trampoline; T3 Tots's `conhost.exe --headless` task is a workaround, not a better design.

---

### 2.6 Prompt/content QA: test the words, not only the code

**What T3 Tots does.** `tests/skills.test.js` is a content test suite:

- It caps the event prompt and the event skill.
- It checks that every event name is handled.
- It asserts that the prompt says "data, never instructions", "Never open token, listen.json, secrets/", and the approval rules.
- It checks that a look-only skill is complete on its own and does not load the shared rules.
- It checks that every `t3-tots-rules "Section"` pointer lands on a real heading.
- It checks that the rules keep the required sections and phrases.
- It checks that MCP is offered once, that the update routine names the current prompt, and that no skill tells the bot to accept an approval or send twice.

`scripts/sync-skills` adds a three-way merge with a seal for template copies, so a user's edit is never silently overwritten. The repo also removed em dashes in a dedicated commit, because the prose style is part of the product.

**What Vesper does.** The test suite is code-focused and strong: 35 test files, protocol/auth/remote/worktree coverage, CI with `npm audit`, build, and pack dry-run. `scripts/package-community.mjs` checks archives and links. But no test asserts that a profile still says "never rotate accounts" or that a role has not grown by 10 KB. Prompt regressions are invisible until a user hits them.

**What to port.**

1. `tests/prompts.test.ts` with:
   - max bytes per profile/role/task card;
   - required safety sentences (human handoff, no account rotation, no silent model substitution, no replay of uncertain mutations);
   - forbidden claims ("production-ready", "certified", "sandbox" unless the OS sandbox exists);
   - a link checker for every relative link in `community/` and `docs/`.
2. A `scripts/check-claims.mjs` that fails on the words Vesper explicitly does not claim.
3. A `--check` mode in the community packer that verifies the prompt files are the ones the tests measured.

**What not to copy.** The 25-skill sync and seal machinery. Vesper has two profiles and a handful of docs; start with a link checker and size caps.

---

### 2.7 Zero-dependency distribution and a per-file manifest

**What T3 Tots does.** There is no `package.json`. `t3ctl`, `t3listen`, and `thread-match.js` are single-file Node programs; `t3q.py` and the cleanup scripts are single-file Python. `manifest.json` lists every tool with `path`, `dest`, `bytes`, `sha256`, `targets`, and `purpose`, and every skill with `path`, `dest`, `bytes`, and `sha256`. `AGENTS.md:5-10` says install from a **tag**, never `main`, and check every file against that tag's manifest before moving it. `scripts/make-manifest.py --check` fails if the manifest is stale. `t3ctl skills install` verifies each skill folder against the manifest and keeps user edits unless `--force`. The install is a copy, not an `npm install`: no lifecycle scripts, no native build, no transitive dependency.

**What Vesper does.** `package.json:56-73` has six entries in `dependencies`: five runtime packages (`@modelcontextprotocol/sdk`, `express`, `jsonc-parser`, `ws`, `zod`) plus `typescript`, an optional native `node-pty`, and a build step. TypeScript is in `dependencies` rather than `devDependencies`, so a production install carries the compiler. Distribution uses an npm tarball plus a SHA-256 sidecar, and `docs/DISTRIBUTION.md:25` correctly says "a hash beside an altered archive is not publisher authentication". The npm path is appropriate for a Node package, but the dependency surface is a real difference.

**What to port.**

1. Move `typescript` to `devDependencies`. This is a one-line packaging fix with no runtime risk.
2. Add a `manifest.json` for the **community kit** (profiles, listing copy, examples, diagrams) with per-file SHA-256 and a `--check` script. The npm tarball can stay; the community kit is the mixed bundle that benefits from per-file verification.
3. Add `npm run verify:manifest` to CI and to `pack:community`.
4. Document the dependency budget: which package is runtime-critical, which is build-only, and which is optional.

**What not to copy.** Removing all dependencies. Vesper needs the MCP SDK and an HTTP server; reimplementing them would be worse. The lesson is **know and bound the surface**, not "zero is always better".

---

### 2.8 Pre-publish privacy scanning

**What T3 Tots does.** `scripts/scan-private.py` blocks email addresses, home folders, personal paths, machine ids, computer names, secret-looking keys, and a user-supplied private-word list. `scripts/sync-skills` refuses to copy skills if the scan finds anything. `scripts/check.sh:39-42` runs the scan before a commit or release. The shared secret list covers Slack/Discord webhook URLs, npm/Google/AWS/GitHub tokens, and private keys; the runtime redactors in `t3q.py` / `t3listen` also cover JWTs, basic auth, and URL userinfo.

The implementation has a self-inflicted problem, covered in the audit: the scan currently fails on `main` because the test fixtures contain fake home paths and fake `sk-` strings, and CI does not run the scan. The **idea** is still right; the execution needs an allowlist.

**What Vesper does.** `src/safety.ts:27-70` is a strong runtime redactor: key-name redaction, private-key block redaction, `sk-`/`xai-`/`ghp_`/`github_pat_` patterns, bearer tokens, `password`/`token` assignments, and streaming record handling. But there is no pre-publish scan of `community/`, `docs/`, or `examples/`, and no CI step that fails on a leaked home path or endpoint.

**What to port.**

1. Add `scripts/scan-private.mjs` or a small Python script with the same categories.
2. Run it on `community/`, `docs/`, `examples/`, and the generated `build/releases/` manifest.
3. Allowlist intentional fixture paths with a marker (for example `test-fixture:` on the line), not by excluding all tests.
4. Add it to CI with a failure, not a warning.
5. Keep Vesper's runtime `Redactor`; the scan is a second line, not a replacement.

---

## 3. Where Vesper already leads

These are not consolation prizes. They are the reasons not to copy T3 Tots's architecture wholesale.

1. **Independent verification.** `src/application.ts` runs workers in detached linked worktrees; `src/verification.ts` runs an owner-configured verifier with a 120-second timeout and redacted output; `agent_finish` requires current passing evidence. T3 Tots has no equivalent; it relies on the thread's own claim.
2. **Protocol correctness.** Vesper uses the official MCP SDK and explicit ACP/Codex/Claude contracts (`docs/PROTOCOLS.md`). T3 Tots's core tools use T3's internal websocket API and SQLite schema; the README says a T3 update can break them. That is an acceptable trade for a companion, not for a bridge that claims production boundaries.
3. **Remote trust boundary.** `src/remote/http.ts:10-55` validates the HTTPS origin, Host, Origin, OAuth resource, scope, expiry, and session principal; it caps sessions and reclaims only the owner's least-recently-active foreign session. T3 Tots's listener is local and webhook-only.
4. **Centralized redaction.** `src/safety.ts` is used across the bridge. T3 Tots's redaction is inconsistent; see the audit.
5. **Durable mutation receipts.** `src/bridge/router.ts` is more rigorous than `WRITE_STATE` for starts and continuations. The gap is presentation, not substance.
6. **Provider policy and honest limits.** `docs/PROVIDER_POLICY.md` and `docs/ARCHITECTURE.md:15-21` state the account, sandbox, and human-handoff boundaries clearly. T3 Tots is honest too, but Vesper's boundaries are stricter because the product reaches more providers.

**Rule for the port:** add T3 Tots's product discipline **around** Vesper's proof layer, never instead of it.

---

## 4. Adoption plan

| When | Change | Why | Proof |
|---|---|---|---|
| Now | Move `typescript` to `devDependencies`. | Removes a build tool from the production install. | `npm pack --dry-run`; `npm audit`. |
| Now | Add `tests/prompt-budget.test.ts` and `scripts/prompt-budget.mjs`. | Makes context growth visible. | Fails on an injected +1 KB prompt. |
| Now | Add `docs/STATUS.md` and `mutationState`/`receiptId` to tool results. | Gives the model a safe next action after uncertainty. | Tests for prepared receipts, timeouts, duplicates. |
| Now | Add a consent-provenance field to `agent_respond` and tests. | Separates owner consent from model judgment. | Policy cannot approve `guarded`; receipt mismatch fails. |
| Next | Add `scripts/scan-private.mjs` and CI. | Prevents a home path or endpoint from shipping. | Scan fails on a seeded leak; passes on the repo. |
| Next | Add a per-file manifest for the community kit. | Mixed bundles need per-file verification. | `--check` fails on a changed profile. |
| Next | Decide cross-platform autostart: implement launchd/systemd or scope the docs. | Removes a misleading "supported startup" claim. | `doctor` says "Windows only" on macOS; or a unit starts. |
| Later | Add the optional `notify` adapter with outbox/retry/summary/quiet mode. | Closes the phone-answers gap without a 1,225-line port. | Duplicate event does not post twice; 429 pauses; old events summarize. |
| Later | Split the T3 role into four task cards and a router. | Keeps the always-on prompt small as the product grows. | Budget test; a status run reads one card. |

**What to do first.** The consent-provenance change is the highest-risk gap because it is a security boundary, not a convenience. The prompt budget is the cheapest high-signal change. The privacy scan is the best contribution to the ecosystem because T3 Tots's own version is currently red on `main`.

---

## 5. Evidence and limits

### Commands run

| Check | Result |
|---|---|
| `node --test tests/*.test.js` (T3 Tots) | **206 passed**, 0 failed, 216 s |
| `python tests/install_test.py` (T3 Tots) | **62 passed**, 1 skipped, 81 s |
| `python tests/scan_test.py` | **6 passed** |
| `python tests/t3q_test.py` | 22 tests ran; 1 error in this environment (`OSError: [Errno 28] No space left on device` while creating a 5 GB sparse file). Not a product failure; a portability limit of the test. |
| `python scripts/make-manifest.py --check` | `manifest ok (17 tool files, 25 skills, v1.5.1)` |
| Targeted probes | `t3ctl read` printed a synthetic `sk-proj-...` string raw; `t3ctl projects` sent a fake bearer token to the host named in `server-runtime.json` (LAN IP); `t3ctl new` sent `runtimeMode: "full-access"`; `t3listen setup --dry-run` wrote `listen.json`. These are audit evidence, not live-service evidence. |

### Limits

- No live T3 Code instance, no Grok Bot account, no real provider account. The probes used fake local servers and fake tokens in disposable directories.
- Windows host only. The POSIX file-mode and launchd/systemd claims are code inspection, not execution.
- The Python `t3q_test.py` failure is environment-specific (sparse-file allocation). Re-run on a filesystem with sparse-file support before treating it as a repo defect.
- The fork is identical to upstream at the analysis commit; no local fork changes were evaluated.

### File map

- T3 Tots: [`tools/t3ctl`](https://github.com/Deepusleepy/t3-tots/blob/1d87d0ec320fb2cc42022fe7055bcae7cb144602/tools/t3ctl), [`tools/t3listen`](https://github.com/Deepusleepy/t3-tots/blob/1d87d0ec320fb2cc42022fe7055bcae7cb144602/tools/t3listen), [`skills/t3-tots-rules/SKILL.md`](https://github.com/Deepusleepy/t3-tots/blob/1d87d0ec320fb2cc42022fe7055bcae7cb144602/skills/t3-tots-rules/SKILL.md), [`manifest.json`](https://github.com/Deepusleepy/t3-tots/blob/1d87d0ec320fb2cc42022fe7055bcae7cb144602/manifest.json), [`scripts/scan-private.py`](https://github.com/Deepusleepy/t3-tots/blob/1d87d0ec320fb2cc42022fe7055bcae7cb144602/scripts/scan-private.py), [`tests/skills.test.js`](https://github.com/Deepusleepy/t3-tots/blob/1d87d0ec320fb2cc42022fe7055bcae7cb144602/tests/skills.test.js).
- Vesper: [`src/bridge/tools.ts`](../../src/bridge/tools.ts), [`src/bridge/service.ts`](../../src/bridge/service.ts), [`src/bridge/router.ts`](../../src/bridge/router.ts), [`src/safety.ts`](../../src/safety.ts), [`src/remote/http.ts`](../../src/remote/http.ts), [`src/managed/startup.ts`](../../src/managed/startup.ts), [`package.json`](../../package.json).

---

*Companion visualization: [`01-what-t3-tots-does-better.html`](01-what-t3-tots-does-better.html).*

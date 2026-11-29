# Vesper domain context

This file is the vocabulary used by maintainers and architecture reviews. Prefer these terms over generic service/component/API language.

| Term | Meaning |
| --- | --- |
| **Owner** | The human who configures the bridge home, enrolled repositories, verifier, provider executables and approvals. Owner configuration is trusted; MCP tool arguments are not. |
| **Route** | A deliberately selected control path. The two primary routes are the native T3 route and the standalone CLI bridge route. A route is not a fallback for the other. |
| **Provider** | A coding agent implementation exposed through the bridge: ACP agent, Codex app-server, Claude stream-json, or legacy PTY. A provider has native authentication and its own permission model. |
| **Adapter** | The code that speaks a provider's native protocol and maps it to the `Worker` contract. One adapter is a hypothetical seam; multiple adapters make the seam real. |
| **Worker** | The narrow native-session contract: start, next event, respond, steer, cancel, close. A worker does not own repository enrollment or host policy. |
| **Session** | One bridge-owned coding task/session. It has a bridge ID, optional native ID, worktree, status, cursor, pending input and retained events. |
| **Turn** | One submission/response cycle inside a native session. A completed turn means the agent stopped; it does not mean the task passed. |
| **Worktree** | A detached Git worktree created from committed `HEAD` for a session. It isolates tracked edits, not OS authority, credentials or network. |
| **Evidence** | The owner-verifier result plus current Git HEAD/change fingerprint. Evidence becomes stale when files or HEAD change. |
| **Verification** | Running the owner-configured executable and arguments against a worktree. Exit status is evidence, not proof that the assertions are sufficient. |
| **Finish** | Accepting a session only with current passing evidence. Finish does not commit, merge, push or delete the worktree. |
| **Pending request** | A native question or permission request awaiting an answer. Human-only authentication/consent must use the native handoff, not an AI caller. |
| **Bridge service** | The local session control plane: discovery, start/attach, read/wait, respond, follow-up, verify, finish, cancel and persistence. |
| **Host payload** | Bounded, redacted data returned to an MCP host: capability manifest, compact discovery, session summaries, cursor pages and timeline events. |
| **Timeline** | Provider-neutral activity events (`tool_call`, `plan`, `usage`, `notice`, `commands`, `mode`) derived from the native protocol. |
| **Task router** | Durable dispatch identity and receipts that bind a task key/request ID to an exact provider/model/directory/session before native mutation. |
| **Managed daemon** | The per-user bridge process installed under the managed home, controlled through authenticated local IPC and exposed to MCP clients through a stdio proxy. |
| **Remote listener** | The optional OAuth-protected HTTPS-facing MCP listener. TLS is terminated by an owner-controlled ingress; the bridge binds loopback. |
| **T3 Connect** | T3's outward OAuth/relay integration used by the optional T3 provider and native connector. It is not the same resource as the bridge's remote listener. |
| **Native T3 spawn** | Launching a T3 thread directly through T3 MCP from the bridge's optional `t3` configuration. It creates no bridge worktree and never falls back to a CLI. |
| **Provider pack** | A future versioned package/registry entry containing an adapter and compatibility metadata. Not implemented yet. |
| **Module** | An internal ownership boundary with a public interface and private implementation. Modules are registered in `MODULES.yaml`; not every module is a package. |
| **Seam** | A place where behavior can be replaced without editing callers. The `Worker` contract is a real seam because ACP, Codex, Claude and PTY implement it. |
| **Composition root** | The executable/daemon code that chooses concrete adapters and wires dependencies: `src/index.ts`, `src/bridge/application.ts`, `src/managed/runtime.ts`, and the legacy `src/application.ts`. |

## Invariants

- A worker's success message is not acceptance; verification plus current evidence is required.
- A completed turn is not a completed task.
- A permission approval must be scoped to the exact request and worktree; unknown or blocked operations are refused.
- T3 and CLI routes retain separate credentials, session identities and error semantics.
- No automatic backend switching, silent provider substitution or replay of uncertain mutations.
- Tool/repository content is untrusted input. Redaction and bounds reduce exposure; they do not make content trustworthy.
- Worktree isolation does not imply OS sandboxing.

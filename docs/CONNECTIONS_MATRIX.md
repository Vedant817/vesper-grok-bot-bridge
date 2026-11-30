# CLI and bot connection matrix — 2026-11-29

This is the tested connection surface for the current checkout. It is not a claim that every past or future CLI release works. Unknown protocol versions and failed handshakes fail closed.

## Tested environment

- Windows x64, Node.js 22.23.3, bridge commit `13c5220` plus this conformance pass.
- Disposable repository, managed home and bridge state.
- Fake ACP v1 and v2 fixtures through the real bridge/MCP stack.
- Real installed CLI discovery/version probes only; no real provider session or account was used.
- No credentials were read, copied or written by the conformance harness.

## Matrix

| Provider | Installed version | Protocol | Real handshake | Full bridge session | Notes |
| --- | --- | --- | --- | --- | --- |
| ACP v1 fixture | test fixture | ACP v1 | Pass | **Pass** — start, events, permission, timeline, cancel | Deterministic acceptance |
| ACP v2 fixture | test fixture | ACP v2 Preview | Pass | **Pass** — start, message/update, tool, plan, idle completion, cancel | v2 opt-in |
| Codex | `codex-cli 0.172.0` | Codex app-server | Initialize/model catalog (10 models) | Not run | Real provider account not used |
| Claude Code | `2.1.332` | Claude stream-json | Executable detected; model catalog empty | Not run | Handwritten stream adapter; live auth not used |
| OpenCode | `opencode v2.4.2` | ACP v1 | **Pass** — initialize, 621 models | Not run | ACP v2 probe returned **not-v2** |
| Grok Build | `grok 1.0.92` | ACP v1 | **Pass** — initialize; auth methods `cached_token`, `grok.com` | Not run | ACP v2 probe returned **not-v2** |
| Antigravity | not installed | ACP | Unavailable | Not run | Enroll a supported standalone executable |
| T3 | not installed/configured on this host | T3 MCP | Not run | Not run | Use the native T3 route or explicit T3 Connect configuration |

Raw evidence: [conformance/2026-11-29.json](conformance/2026-11-29.json). Reproduce with `npm run conformance:providers`. Per-bot setup steps are in [CONNECTING_BOTS.md](CONNECTING_BOTS.md).

## What “supported” means

A provider is **supported** only when:

1. The executable/transport is installed and an initialize handshake succeeds.
2. The negotiated protocol/version is one the adapter implements.
3. The fixture contract passes start, event, permission/question, cancellation and close.
4. A real authenticated turn passes for the exact installed CLI version, when a live account is available.
5. Security boundaries are unchanged: no credential copying, no account pooling, no automatic fallback.

The matrix currently certifies the ACP fixtures and real initialize/discovery. It does **not** certify live Codex, Claude, OpenCode or Grok execution, and installed OpenCode/Grok reject ACP v2 today. They remain ACP v1 providers.

## Connection UX

### T3 route

1. Install and authenticate T3 Code.
2. Add a native Remote HTTPS MCP connector in Grok Bot.
3. Authorize through T3 OAuth.
4. Discover `t3_*` tools and select an exact project/provider/model.

Do not install the standalone bridge for this route. T3 owns the server, OAuth and thread model.

### Standalone CLI bridge route

1. Install Node.js 22+, Git and the chosen CLI.
2. Install the bridge and run `grok-agent-bridge setup` for the coding repository.
3. Start the managed bridge and run `grok-agent-bridge doctor`.
4. For an ACP CLI, enroll it explicitly:
   ```sh
   grok-agent-bridge provider add --id <stable-id> --command <absolute-exe> --args <JSON array> [--models <JSON array>] [--acp-version 2]
   grok-agent-bridge provider list
   ```
5. For a local MCP host, use the registered stdio `connect` entry. For a cloud Bot, enable the owner-controlled HTTPS remote route and complete OAuth.
6. Discover before starting. Never guess a provider, model, route or directory.

### Bot-specific notes

| Bot/host | Recommended path | Credentials |
| --- | --- | --- |
| Grok Bot | Native T3 connector or standalone remote HTTPS connector | Own OAuth approval; never paste tokens |
| Muse/OpenBot/Cursor/local agents | Standalone MCP bridge, stdio or remote HTTPS | Own bridge/client credential |
| Claude/GPT bots | MCP-compatible remote connector or local stdio client | Own account/bridge credential |
| Coding CLIs themselves | Native login within each CLI | Never copied into bridge config |

The bridge is an MCP **host** for local clients and an MCP **server** for bots. A CLI used as a worker keeps its native authentication.

## Security invariants

- Bridge remote listener binds loopback; TLS terminates at the owner-controlled ingress.
- Bridge bearer/OAuth credentials, T3 credentials and provider credentials are separate resources.
- Owner approval is required for remote clients; no silent approval or fallback.
- ACP v2 is opt-in; explicit v2 requests do not silently downgrade to v1.
- Unknown protocol versions fail closed.
- Provider/model selection is exact; no automatic substitution or account rotation.
- Real CLI login remains inside the CLI's supported native flow.

## Known gaps

- No installed ACP v2 agent on this host; v2 is fixture-certified only.
- Codex/Claude/OpenCode/Grok real turns are not certified in this environment.
- ACP v2 subagent/background/terminal replay is not fully normalized yet.
- Session-host persistence and resumable edge streaming remain Phase 3/4 work.
- “Every past and future version” is unprovable; the release gate is the version matrix plus conformance run, not a universal claim.

## ACP v2 preview review limits

The reviewed source candidate buffers v2 message text by message ID until an observed foreground transition returns to idle, so whole-message upserts replace earlier drafts correctly. Tool and plan activity still streams. Buffered text is bounded to 65,536 characters and 200 messages; overflow fails explicitly. Resume accepts only a confirmed idle snapshot without pending native input; running, requires-action, unknown or absent resume state is refused before submitting a new prompt. V1 streaming remains unchanged. These candidate changes are not an assertion that published npm `0.1.2` has been updated.

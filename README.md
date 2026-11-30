# Vesper Grok Bot Bridge

[![Verify](https://github.com/Vedant817/vesper-grok-bot-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/Vedant817/vesper-grok-bot-bridge/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/grok-bot-mcp-agent)](https://www.npmjs.com/package/grok-bot-mcp-agent)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

An MCP server and CLI bridge that lets AI assistants (Grok Bot, ChatGPT, Claude, Codex, OpenCode) supervise coding agents safely. It starts tasks in isolated Git worktrees, streams bounded activity and diffs, delegates scoped technical questions, and requires owner-configured test verification before accepting changes.

[Quick Start](#choose-your-setup) · [Connecting Clients](#connect-a-client) · [MCP Tools](#mcp-tools) · [System Architecture](#system-architecture) · [Security](#security-and-trust-boundaries) · [Documentation](docs/README.md)

---

## Highlights

- **Two explicit supervision routes:** Connect directly to T3 Code (`t3_*` tools via T3 Connect) or supervise standalone coding CLIs through this bridge (`agent_*` tools).
- **Isolated worktrees & verification gates:** Every bridge session runs in a detached Git worktree and cannot be marked finished (`agent_finish`) without a passing verification evidence ID from `agent_verify`.
- **Host-neutral MCP transport:** Auto-registers local stdio clients (`Codex`, `Claude Code`, `OpenCode`) during `setup`, and provides Streamable HTTP (`/mcp`) with OAuth 2.1 + PKCE and legacy SSE (`/sse`) for remote assistants.
- **Strict identity & payload bounds:** Pins exact providers and models with no silent substitution, redacts configured secrets before clipping, and paginates reads within byte budgets.

---

## Choose your setup

### Option A: Standalone coding CLIs (npm install)

**Prerequisites:** [Node.js 22+](https://nodejs.org/en/download), [Git](https://git-scm.com/downloads), an authenticated coding CLI (`codex`, `claude`, `opencode`, `grok`, or another ACP agent), and an existing Git repository with at least one commit and a test/check script.

```sh
npm install -g grok-bot-mcp-agent@0.1.2
grok-agent-bridge setup --repository "C:/Code/my-project"
grok-agent-bridge doctor
grok-agent-bridge call agent_discover
```

On macOS or Linux, pass your POSIX repository path (for example `"/Users/you/Code/my-project"`).

**What `setup` does:**
- Creates a per-user managed home, installs locked runtime dependencies, and protects local credentials.
- Enrolls your repository and detects its verification command (`enrollment.enrolled: true`).
- Registers supported local MCP clients (`Codex`, `Claude Code`, `OpenCode`) and enables Windows sign-in autostart (pass `--no-autostart --no-clients` to configure those manually).

**Next steps:**
- Verify `doctor` reports `healthy: true` and `agent_discover` lists your target provider with `available: true`.
- If project enrollment could not detect a verifier automatically, see [enrollment troubleshooting](docs/GETTING_STARTED.md#project-enrollment-failed).
- For ACP workers (`OpenCode`, `Grok Build`, `codex-acp`, `Antigravity`), complete [provider enrollment](docs/CLI_CONNECTIONS.md).
- For full installation options (including publisher `.tgz` archives and maintenance commands), see the [Community Setup Guide](docs/GETTING_STARTED.md) and [Distribution Guide](docs/DISTRIBUTION.md#install-the-standalone-runtime).

### Option B: T3 Code (T3 Connect)

If you already use T3 Code, enable T3 Connect in your environment and register its HTTPS `/mcp` URL with your assistant, or add the [Vesper T3 template](https://x.ai/bot/H2br1687IFJlyapDHroic). Follow [T3 Connect Setup](docs/T3_CONNECT_QUICKSTART.md) and the [T3 Bot Role](docs/T3_BOT_INSTRUCTIONS.md). You do not need to install this npm package for the T3 Connect route.

---

## Connect a client

| Client | Transport | Setup guide |
| --- | --- | --- |
| **Codex, Claude Code, OpenCode (local)** | Local stdio | Auto-registered by `setup`; restart the client to load the server, or use [manual stdio setup](docs/CONNECTING_BOTS.md#local-stdio-clients). |
| **Grok Bot** | Remote HTTPS + OAuth PKCE | Add [Vesper CLI](https://x.ai/bot/BuUvKwDGbSoqwNvNDreQk) and follow [remote HTTPS enrollment](docs/STANDALONE.md#remote-https-enrollment). |
| **ChatGPT, Claude Desktop & other hosted bots** | Remote HTTPS + OAuth PKCE | Expose the loopback gateway through an owner-controlled HTTPS reverse proxy or tunnel, then approve OAuth locally per [Connecting Bots](docs/CONNECTING_BOTS.md). |
| **Custom ACP v1/v2 workers** | Child-process stdio | Register exact executables with `grok-agent-bridge provider add` ([CLI Connections](docs/CLI_CONNECTIONS.md)). |

Once connected, verify discovery without mutating files by asking your assistant:

> Discover my enrolled repositories and bridge providers. Report what is available without starting a task or editing files.

See [trying your first task](docs/GETTING_STARTED.md#try-your-first-task) for the full review, verification, and acceptance workflow.

---

## MCP tools

Published `grok-bot-mcp-agent@0.1.2` exposes the core bridge toolset (`agent_*`):

| Tool | Purpose |
| --- | --- |
| `agent_discover` | List installed providers, exact model IDs, availability, and enrolled imports. |
| `agent_dispatch` | Route a task by `taskKey`, provider, model, directory, and `requestId` (`auto`, `new`, or `continue`). |
| `agent_start` | Start a new isolated worktree session directly. |
| `agent_monitor` / `agent_wait` | Check active sessions, pending input, and stall warnings, or wait for new cursor activity. |
| `agent_read` | Read bounded, redacted session events and pending questions/permissions. |
| `agent_respond` | Answer a pending technical question or approve/deny a scoped permission request. |
| `agent_followup` | Continue a completed turn in the same native session with review feedback. |
| `agent_verify` | Run the immutable owner-configured verifier and capture Git HEAD/diff evidence. |
| `agent_finish` | Accept work using a passing `evidenceId` (never merges or pushes automatically). |
| `agent_cancel` / `agent_resume` / `agent_attach` | Cancel active runs, resume interrupted sessions, or attach to owner-enrolled native worktrees. |

> **On `main` (post-`0.1.2` source):** Adds `agent_capabilities` (compact route/limit manifest), `agent_timeline` (normalized tool-call, plan, usage, and mode events), `agent_sessions` (compact session list), and optional direct T3 launch tools (`agent_t3_projects`, `agent_t3_spawn`). See [Bridge Operations](docs/BRIDGE.md) and [Routes](docs/ROUTES.md).

---

## System architecture

The T3 Connect route and the standalone CLI bridge route use separate MCP servers, session identities, and OAuth credentials.

```mermaid
flowchart TB
  Owner["Owner / Developer"]
  Bot["Assistant (Grok Bot / ChatGPT / Claude / Local CLI)"]
  Owner -->|"Task and acceptance criteria"| Bot
  subgraph T3Route["Route A: T3 Code (T3 Connect)"]
    Relay["T3 Connect (HTTPS /mcp + T3 OAuth)"]
    T3["T3 Code MCP Server (t3_* tools)"]
    T3Workers["T3-configured providers"]
    Relay <-->|"T3-managed relay"| T3
    T3 <-->|"T3 orchestration"| T3Workers
  end
  subgraph CLIRoute["Route B: Standalone Bridge (Owner Host)"]
    Gateway["Owner HTTPS Ingress (Reverse proxy / tunnel / OAuth PKCE)"]
    Bridge["Standalone MCP Bridge (Node.js 22+, Express 5, MCP SDK, Zod)"]
    Router["TaskRouter + BridgeService (Sessions, receipts, bounded reads)"]
    Native["Worker Adapters (Codex app-server, Claude stream-json, ACP v1/v2)"]
    Work["Detached Git Worktrees + Immutable Verifier"]
    State[("Owner-local State (JSON snapshots, receipts, hardened credentials)")]
    Gateway <-->|"127.0.0.1 HTTP + bearer"| Bridge
    Bridge <-->|"Validated agent_* calls"| Router
    Router <-->|"Stdio protocols"| Native
    Native <-->|"Isolated edits and checks"| Work
    Router <-->|"Persist / recover"| State
    Router -->|"Verify then finish"| Work
  end
  Bot <-->|"T3 OAuth"| Relay
  Bot <-->|"Bridge OAuth"| Gateway
  Native <-->|"Native CLI auth"| APIs["Provider APIs / Accounts"]
  classDef core fill:#dbeafe,stroke:#2563eb,color:#10254a
  classDef external fill:#f1f5f9,stroke:#64748b,color:#172033
  class Bridge,Router core
  class Owner,Bot,APIs,Relay,T3,T3Workers external
```

All five system diagrams (overview, networking, OAuth, task lifecycle, and module boundaries) are available in [docs/diagrams](docs/diagrams/README.md) and [System Design](docs/SYSTEM_DESIGN.md).

---

## Security and trust boundaries

- **Owner configuration is authoritative:** Repositories, verification commands, and provider executables are configured locally by the owner. Untrusted MCP tool arguments cannot supply executables, verifier commands, or credentials.
- **Single-owner, loopback-first transport:** The HTTP listener binds `127.0.0.1` only. Remote access requires an owner-controlled HTTPS tunnel/reverse proxy, OAuth 2.1 + PKCE, Host/Origin validation, and local request approval ([Network Security](docs/NETWORK_SECURITY.md)).
- **Secret redaction & bounded output:** Configured secrets are redacted before payload clipping and persistence; however, redaction is not an OS sandbox and the coding computer remains single-owner.
- **No silent substitution or uncertain replay:** Requested providers and models are pinned explicitly. Authentication, MFA, CAPTCHA, payments, and quota limits remain human handoffs.
- **Provider compliance:** Review [Provider Policy](docs/PROVIDER_POLICY.md) and the [CLIProxyAPI Assessment](docs/research/CLIPROXYAPI.md) before deploying hosted or subscription-backed workers.

---

## Development

Cloning the repository is only needed to contribute or build pre-release artifacts:

```sh
git clone https://github.com/Vedant817/vesper-grok-bot-bridge.git
cd vesper-grok-bot-bridge
npm ci
npm run lint
npm run arch:check
npm test -- --no-file-parallelism --maxWorkers 1
npm run build
npm run pack:community
```

`npm run pack:community` generates the installable CLI runtime archive (`grok-bot-mcp-agent-*.tgz`), publisher template source kit, SHA-256 checksums, and release manifest under `build/releases/` without publishing or modifying global state.

See [CONTRIBUTING.md](CONTRIBUTING.md) for module boundaries, [docs/README.md](docs/README.md) for the full documentation index, [docs/VERIFICATION.md](docs/VERIFICATION.md) for test coverage and limits, and [docs/LEGACY_SUPERVISOR.md](docs/LEGACY_SUPERVISOR.md) for the standalone API-key supervisor mode.

---

## License

Unofficial community project released under the [MIT License](LICENSE). Not affiliated with or endorsed by xAI or coding-CLI vendors.

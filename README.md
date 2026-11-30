# Vesper Grok Bot Bridge

[![Verify](https://github.com/Vedant817/vesper-grok-bot-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/Vedant817/vesper-grok-bot-bridge/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/grok-bot-mcp-agent)](https://www.npmjs.com/package/grok-bot-mcp-agent)

Use Grok Bot to supervise coding agents: start a task, inspect the agent's response, resolve delegated technical input, request improvements in the same session, and review real verification before accepting work.

**No clone or source build required.** Install the published npm package once, then connect your assistant to your own coding computer.

## Start here

- **New to terminal commands?** Follow [community setup](docs/GETTING_STARTED.md): prerequisites, installation, success checks and troubleshooting.
- **Already use T3 Code?** Add [Vesper — T3](https://x.ai/bot/H2br1687IFJlyapDHroic) and follow [T3 Connect setup](docs/T3_CONNECT_QUICKSTART.md). T3 supplies its own connection; no bridge package is needed.
- **Use coding CLIs without T3?** Use the quick install below. Add [Vesper — CLI](https://x.ai/bot/BuUvKwDGbSoqwNvNDreQk) if you want Grok Bot to supervise them.

## Quick install — no clone

Install [Node.js 22 or newer with npm](https://nodejs.org/en/download), [Git](https://git-scm.com/downloads), and your chosen coding CLI. Sign in through that CLI's native login first. Your own project needs Git history and a real test/check command.

Open PowerShell on Windows or Terminal on macOS/Linux. Replace the quoted path with **your own existing coding project**, not a Vesper checkout:

```sh
npm install -g grok-bot-mcp-agent@0.1.2
grok-agent-bridge setup --repository "C:/Code/my-project"
grok-agent-bridge doctor
grok-agent-bridge call agent_discover
```

On macOS/Linux use a path such as `"/Users/you/Code/my-project"`. This guide pins the currently verified npm version; see [npm](https://www.npmjs.com/package/grok-bot-mcp-agent) for published releases.

**Success checks:** setup reports `enrollment.enrolled: true`; `doctor` reports `healthy: true`; discovery includes your selected provider with `available: true`. Availability does not prove provider login, balance or a successful coding task. If enrollment needs a verifier, follow [the fix](docs/GETTING_STARTED.md#project-enrollment-failed). ACP providers need [one-time enrollment](docs/CLI_CONNECTIONS.md).

Setup installs a per-user bridge, registers supported local MCP clients, and configures Windows sign-in startup by default. Add `--no-autostart --no-clients` to `setup` to manage those yourself. Setup can download runtime dependencies. Windows has the most validation; macOS/Linux startup and live acceptance have separate limits in [managed installation](docs/BRIDGE.md).

## Connect your assistant

**Local Codex, Claude Code or OpenCode:** restart the client after setup so it loads its MCP registration. Ask it to discover bridge providers and repositories without starting a task. Local connections need no public tunnel. For other clients, use [manual stdio configuration](docs/CONNECTING_BOTS.md#local-stdio-clients).

**Grok Bot:** add [Vesper — CLI](https://x.ai/bot/BuUvKwDGbSoqwNvNDreQk), then complete [remote HTTPS enrollment](docs/STANDALONE.md#remote-https-enrollment). A Bot template supplies instructions; it does not install software or connect your computer.

**ChatGPT, Claude Desktop and other hosted assistants:** use [the per-host guide](docs/CONNECTING_BOTS.md). Cloud access needs your public HTTPS `/mcp` endpoint, a tunnel or reverse proxy, and local OAuth approval. The bridge does not create a hosted endpoint. There is currently no graphical installer or one-click cloud setup; someone familiar with tunnels may need to help with that step.

For your first connection check, ask:

> Discover my enrolled repositories and bridge providers. Report what is available without starting a task or editing files.

Then select an exact repository, provider and model. See [your first task](docs/GETTING_STARTED.md#try-your-first-task) for reviewing changes and verification. No xAI API key is needed for bridge mode.

For upgrades, adding projects, disconnecting or uninstalling, see [maintenance and recovery](docs/GETTING_STARTED.md#update-or-remove-the-bridge).

## System architecture

The two routes are selected explicitly and use separate MCP servers and credentials.

```mermaid
flowchart TB
  Owner["Owner / developer"]
  Bot["Grok Bot / Vesper templates<br/>Supervision, technical answers, review"]
  Owner -->|"Task and acceptance criteria"| Bot
  subgraph T3Route["Route A - T3 product boundary"]
    Relay["T3 Connect<br/>HTTPS /mcp + T3 OAuth"]
    T3["T3 Code MCP server<br/>t3_* tools, projects and threads"]
    T3Workers["T3-configured coding providers<br/>Native sessions and workspaces"]
    Relay <-->|"T3-managed relay connection"| T3
    T3 <-->|"T3-owned orchestration"| T3Workers
  end
  subgraph CLIRoute["Route B - owner coding computer"]
    Gateway["Owner HTTPS ingress<br/>Reverse proxy / tunnel / optional Funnel"]
    Bridge["Standalone MCP bridge<br/>Node.js 22+, TypeScript, Express 5<br/>MCP SDK + Zod"]
    Router["TaskRouter + BridgeService<br/>Exact provider/model, session IDs<br/>Durable receipts and bounded monitoring"]
    Native["Native workers<br/>Codex app-server / Claude stream-json<br/>ACP v1: OpenCode, Grok Build, enrolled adapters"]
    Work["Detached Git worktrees<br/>Owner verifier + SHA-256 change evidence"]
    State[("Owner-local files<br/>JSON snapshots, routing receipts<br/>Protected credentials and runtime records")]
    Gateway <-->|"HTTP to 127.0.0.1<br/>Bridge OAuth bearer on /mcp"| Bridge
    Bridge <-->|"Validated agent_* calls"| Router
    Router <-->|"Child-process stdio protocols"| Native
    Native <-->|"Repository edits and project checks"| Work
    Router <-->|"Persist / recover"| State
    Router -->|"Verify then finish"| Work
  end
  Bot <-->|"MCP over HTTPS<br/>T3 OAuth credential"| Relay
  Bot <-->|"MCP over HTTPS<br/>Separate bridge OAuth credential"| Gateway
  Native <-->|"Provider-managed network / authentication"| APIs["Selected provider services<br/>Native CLI owns account authentication"]
  classDef core fill:#dbeafe,stroke:#2563eb,color:#10254a
  classDef external fill:#f1f5f9,stroke:#64748b,color:#172033
  class Bridge,Router core
  class Owner,Bot,APIs,Relay,T3,T3Workers external
```

All five diagrams are saved in [docs/diagrams](docs/diagrams/README.md), with editable Mermaid sources and SVG exports. See the [full system-design guide](docs/SYSTEM_DESIGN.md) for networking, OAuth, task verification, optional integrations and the technology inventory.

## Alternative installation

If a trusted publisher supplies a runtime `.tgz`, install it by local path. Follow [archive installation](docs/DISTRIBUTION.md#install-the-standalone-runtime) and verify its checksum. An archive does not bundle Node, Git, coding providers or all runtime dependencies. GitHub's source ZIP is for developers.

## T3 MCP: connect once

Install and configure T3 Code and its coding provider, enable T3 Connect, then add your environment's HTTPS `/mcp` URL as a remote Grok Bot connector and approve native OAuth. Do not install this bridge merely to use T3. Follow [T3 setup and acceptance](docs/T3_CONNECT_QUICKSTART.md) and [the T3 Bot role](docs/T3_BOT_INSTRUCTIONS.md).

## Permissions, accounts and availability

Use your own accounts and approved authentication. Keep native approvals, administrator controls and budgets in force. Credentials, MFA, CAPTCHA, payment and human-only approvals remain human handoffs. Stop on quota/policy failures; no account rotation, token extraction, silent model substitution or uncertain task replay. The bridge is not an OS sandbox or a multi-tenant credential proxy.

Read [the current provider-policy review](docs/PROVIDER_POLICY.md) before use or publication. It covers OpenAI, Anthropic, xAI and other workers, including subscription-versus-API and hosted/commercial boundaries. ACP support and passing tests are not vendor approval, and nobody can guarantee immunity from account restrictions.

CLIProxyAPI-style multi-account pooling, automatic failover on quota/authentication errors, and client fingerprint cloaking are not integrated; the [assessment](docs/research/CLIPROXYAPI.md) explains the account and contract risk.

A VPN or Tailscale tunnel protects the network path, not the provider account. See [remote access and network safety](docs/NETWORK_SECURITY.md) for T3 Connect, Tailscale Serve/Funnel and tunnel boundaries.

The coding computer must stay awake and online with its selected backend and tunnel running. Persisted enrollment is not a promise of indefinite OAuth validity. Native Grok Bot approval cards can still interrupt unattended work; physical reboot and app-closed operation remain separate acceptance limits. [Live results and limitations](docs/CLI_CONNECTIONS.md), [verification history](docs/VERIFICATION.md).

## Develop and distribute

Cloning is only needed to change Vesper itself. From a source checkout:

```sh
npm ci
npm run lint
npm test -- --no-file-parallelism --maxWorkers 1
npm run build
npm run pack:community
```

The final command builds the installable CLI/MCP runtime and a **publisher source kit containing both Bot definitions**, with SHA-256 sidecars and a release manifest under `build/releases/`. Ordinary marketplace users do not need the source kit. Nothing is published, enrolled or installed globally by that build. [Distribution guide](docs/DISTRIBUTION.md).

See [CONTRIBUTING.md](CONTRIBUTING.md) for the directory map and contribution workflow, and [the documentation index](docs/README.md) for all guides. The optional [legacy API-key supervisor](docs/LEGACY_SUPERVISOR.md) is documented separately.

Unofficial community integration under [MIT](LICENSE); no vendor endorsement, account-policy approval or universal provider certification is implied.

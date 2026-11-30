# Connecting bots and CLIs

This is the practical connection guide for the current bridge. The bridge exposes one MCP server and two route families:

- **T3 route:** T3 already owns the MCP server and OAuth. Do not install this bridge.
- **Standalone CLI route:** this bridge owns the MCP server, owner approval, sessions and verification.

Hosted bots connect to the standalone route only through an owner-controlled public HTTPS endpoint or a supported tunnel. Local CLIs connect to the same bridge through stdio or managed local HTTP.

## Before connecting any bot

Install the published runtime first: `npm install -g grok-bot-mcp-agent@0.1.2`. No clone or build is needed. If you are new to the terminal, use [community setup](GETTING_STARTED.md). The steps below are for the standalone route; T3 users follow [T3 setup](T3_CONNECT_QUICKSTART.md).

1. Install Node.js 22+, Git and the worker CLI you intend to use.
2. Install the bridge and enroll the repository:
   ```sh
   grok-agent-bridge setup --repository /absolute/path/to/repository
   grok-agent-bridge doctor
   ```
3. For an ACP worker, stop the daemon (because `provider add` refuses a running daemon), enroll an exact provider, and restart (append `--home /path/to/managed-home` to every command below if `setup` used a custom home, or set `GROK_AGENT_BRIDGE_HOME`):
   ```sh
   grok-agent-bridge stop
   grok-agent-bridge provider add --id opencode \
     --command /absolute/path/to/opencode \
     --args '["acp"]'
   grok-agent-bridge provider list
   grok-agent-bridge start
   ```
4. Verify locally before exposing anything (append `--home /path/to/managed-home` if you used a custom home):
   ```sh
   grok-agent-bridge call agent_discover '{}'
   ```
   On builds supporting transport profile v2 (post-`0.1.2`), you can also check `grok-agent-bridge call agent_capabilities '{}'`.
5. Expose the remote MCP endpoint only after local discovery works.

### Expose the standalone endpoint

Hosted bots cannot reach loopback. Terminate TLS at an owner-controlled ingress or tunnel, then publish the public HTTPS origin (if `setup` used a custom home, pass `--home /path/to/managed-home` to every `stop`, `start`, and `remote ...` command below, or set `GROK_AGENT_BRIDGE_HOME`):

```sh
grok-agent-bridge stop
grok-agent-bridge remote enable --origin https://bridge.example.com --port 3001
grok-agent-bridge start
grok-agent-bridge remote status
```

`--origin` must be an exact HTTPS origin with no path, query or credentials. The public MCP URL is `https://bridge.example.com/mcp`. For a quick tunnel, enroll its public origin with `remote enable` and restart; tunnel URLs change when the tunnel restarts.

When the bot opens the connector, it registers and redirects to the bridge authorization page. Approve that exact request locally (again passing `--home /path/to/managed-home` to each `remote` command if using a custom home):

```sh
grok-agent-bridge remote pending
grok-agent-bridge remote approve <exact-request-id>
grok-agent-bridge remote clients
```

`remote status` reports `publicReachability: "not_checked"` — the bridge does not claim your ingress is reachable. Check that separately.

The bridge remote listener binds loopback. TLS must terminate at the owner-controlled ingress. Never expose the loopback port directly. OAuth PKCE is the default hosted-bot path; the private bearer (`remote copy-token`) exists only for clients that cannot do OAuth. Never paste a token into chat.

## Grok Bot

Official flow: [Grok connectors](https://docs.x.ai/grok/connectors) → **New Connector** → **Custom** → enter the MCP server URL and complete authentication.

Requirements:

- The MCP server must be reachable from Grok's cloud; `localhost` needs a tunnel.
- Use the exact public HTTPS `/mcp` URL.
- OAuth authorization is completed in the Grok connector UI.
- The owner approves the pending bridge request locally.

Grok supports a **Remote HTTPS** custom connector and a **Command** connector. Use Remote HTTPS for this bridge; do not paste bearer tokens into chat.

Reference: [Grok custom MCP tunneling](https://docs.x.ai/grok/connectors/custom-mcp-tunneling).

## OpenAI / ChatGPT / GPTs

Official flow: [Connecting custom MCP servers in ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) → **Plugins** → plus button → **Add custom MCP server** → public HTTPS URL or **Secure MCP Tunnel** → authentication → review tools.

Requirements:

- Full MCP custom-server support is currently a Business/Enterprise feature on ChatGPT web; Pro users can connect read/fetch-only custom servers.
- Custom servers are connected from OpenAI's cloud, not the local desktop. Use a public HTTPS URL or OpenAI's Secure MCP Tunnel.
- After connecting, ChatGPT freezes the discovered tool snapshot; changes require an admin refresh.
- Review write actions and use workspace permissions/RBAC.
- Mobile cannot create custom MCP connections.

I interpreted “OpenAI dots” as OpenAI ChatGPT/Apps custom MCP connectors. If you meant **custom GPTs** specifically: GPTs historically connect through **Actions** (an OpenAPI schema), not a raw MCP URL, while ChatGPT's custom MCP connector is the MCP path. Check which surface your workspace exposes; the bridge contract is the same public HTTPS `/mcp` endpoint plus OAuth.

## Claude / Claude Desktop / Cowork

Remote connector flow: [Get started with custom connectors using remote MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) → **Customize → Connectors → Add custom connector** → remote MCP URL → authentication.

Requirements:

- Claude cloud connects to the server from Anthropic's infrastructure, including when using Claude Desktop. The server must be publicly reachable on **HTTPS port 443**.
- Private networks need Anthropic IP allowlisting.
- OAuth is recommended; fixed request headers are possible for API-key/bearer servers.
- For Team/Enterprise, an owner adds the connector in organization settings; members then connect.
- Only connect trusted servers and review write tools.

“Claude duet” is almost certainly **Claude Desktop**. Desktop supports remote custom connectors (the flow above) and local desktop extensions (`.mcpb`). This repository does not package an `.mcpb`; use the remote connector for Desktop, or the legacy developer MCP config below if your Desktop build still exposes it. **Claude Code** is separate and is registered automatically by `setup` as a local stdio client.

## Muse / Meta Muse

Muse supports connectors and remote MCP servers. Consumer flow:

- **Settings → Connectors** (or the in-chat connector flow) → add a custom connector → public HTTPS MCP URL → OAuth sign-in.
- Muse connects from Meta's cloud, not the local machine. The endpoint must be publicly reachable.
- For public connector distribution, Meta's [Muse Connector Platform guidelines](https://platform.muse.ai/docs) require business verification, tool read/write classification, sensitive-write approval, security review and end-to-end QA. That portal is for **publishing** a connector, not for connecting your own bridge.
- **Muse Code** separately supports local/remote MCP servers through its MCP settings. Use the stdio entry below; field names vary by Muse Code version (`mcpServers` versus `mcp_servers`).

UI text can vary by rollout. Use the current Muse Settings → Connectors flow and the official help center; do not assume a generic “paste any MCP URL” flow in every Muse surface.

## Local stdio clients

`grok-agent-bridge setup` registers the managed entry for Codex, Claude Code and OpenCode automatically. For any other local MCP client that accepts a stdio server definition, use the managed launcher:

```json
{
  "mcpServers": {
    "coding-agent-bridge": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [
        "C:\\Users\\<you>\\AppData\\Local\\GrokAgentBridge\\launcher.cjs",
        "connect"
      ]
    }
  }
}
```

On macOS/Linux, the default launcher is `~/.local/share/grok-agent-bridge/launcher.cjs`; use the absolute Node.js path your installation used. If you set `GROK_AGENT_BRIDGE_HOME` or `--home`, point at that home's `launcher.cjs`.

Do not put provider credentials in this file. The launcher uses the bridge's owner-controlled state; worker CLIs keep their own native login.


## Connection table

| Host | Endpoint | Auth | Public internet required? |
| --- | --- | --- | --- |
| Grok Bot | Custom Remote HTTPS `/mcp` | OAuth/owner approval | Yes, or tunnel |
| ChatGPT | Custom MCP `/mcp` or Secure MCP Tunnel | OAuth/workspace policy | Yes, unless tunnel |
| Custom GPTs | Action (OpenAPI), not raw MCP | Action auth | Depends on Action |
| Claude Desktop / Cowork | Custom remote MCP `/mcp` | OAuth or fixed headers | Yes, HTTPS 443 |
| Muse | Custom connector `/mcp` | OAuth | Yes |
| Local Codex/Claude Code/OpenCode | Managed stdio `connect` | Local bridge bearer/control | No |
| Claude Desktop local | Remote connector or `.mcpb`; legacy JSON stdio | Local process / connector auth | Remote connector: yes |
| T3 | T3's own `/mcp` | T3 OAuth | T3-managed |

## Security rules

- Separate bridge OAuth, T3 OAuth and provider-native credentials.
- Owner approval is mandatory for hosted bots; never auto-approve a connector.
- Never put tokens/passwords in URLs, chat, screenshots or source files.
- Use the exact enrolled repository/provider/model; no silent fallback.
- Review write tools; grant the smallest workspace scopes.
- Treat remote MCP servers as untrusted intermediaries; Anthropic/OpenAI/Meta explicitly warn about prompt injection and tool changes.
- Keep TLS at the owner ingress, not inside the bridge.
- Pin/refresh tool snapshots and revoke connectors when no longer needed.

## Connection lab (contributors)

These commands require a source checkout and built `dist`; they are not user installation steps.

Run:

```sh
npm run connection:lab
npm run conformance:providers
```

`connection:lab` starts a disposable bridge and verifies:

- bearer rejection without a token;
- Streamable HTTP initialize/tool calls;
- legacy SSE fallback;
- capability profile and session list;
- authenticated `/healthz`.

Latest evidence: [conformance/2026-11-29-connection-lab.json](conformance/2026-11-29-connection-lab.json).

`conformance:providers` separately runs ACP v1/v2 fixture sessions through the real bridge and probes installed CLI versions without credentials. Evidence: [conformance/2026-11-29.json](conformance/2026-11-29.json).

The PKCE/approval/token exchange path is covered by `tests/remote-oauth-qa.test.ts` (registration, pending approval, token exchange, cross-client session isolation, revocation, capacity). Neither lab emulates Grok/ChatGPT/Claude/Muse hosted OAuth UIs, public ingress, or a live provider turn; those remain owner-account acceptance steps.

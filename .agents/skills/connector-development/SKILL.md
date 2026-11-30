---
name: connector-development
description: Use when changing MCP transports, T3 Connect enrollment, OAuth, remote ingress, tunnels or managed client connectivity.
---

# Connector development

## When to use

- Adding or changing a transport, authentication flow or remote listener.
- Changing Connect enrollment, stdio proxy or tunnel lifecycle.
- Adding a client registration path.

## Do not use

- To merge T3 Connect and the standalone bridge merely because both use OAuth.
- To add public exposure, credential copying or account proxying without explicit owner authorization.

## Workflow

1. Identify the route and resource: T3 Connect, standalone remote listener, managed local daemon, or stdio proxy.
2. Define authentication, authorization, endpoint validation, redirect rules and credential storage separately.
3. Preserve loopback binding and owner approval; do not leak bearer tokens into argv, logs or chat.
4. Add tests for malformed endpoints, cross-origin redirects, expiry/401, approval and revocation.
5. Add a lifecycle test for start/stop/restart and tunnel cleanup.
6. Update `docs/NETWORK_SECURITY.md`, `docs/ROUTES.md`, `MODULES.yaml` and `UPSTREAM.yaml`.

## Rules

- T3 and CLI credentials are separate resources.
- No automatic transport downgrade on authorization failures.
- No credentials in query strings or source files.
- Public ingress remains opt-in; TLS is terminated outside the bridge.

## Required checks

```sh
npm run lint
npm run arch:check
npx vitest run tests/connect-*.test.ts tests/remote-*.test.ts tests/mcp.test.ts
```

## Completion criteria

Auth failures are explicit, resources remain separate, lifecycle cleanup is tested, and security limitations are documented.

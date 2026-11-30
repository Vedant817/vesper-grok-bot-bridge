# Documentation

## Users

- [Start here: community setup without cloning](GETTING_STARTED.md): prerequisites, npm install, local/cloud connections, troubleshooting, updates and removal.
- [Per-host bot connection instructions](CONNECTING_BOTS.md) and [tested connection matrix](CONNECTIONS_MATRIX.md).

- [Choose T3 or standalone CLI supervision](ROUTES.md): two focused Bot templates and their different MCP connections.
- [T3 setup](T3_CONNECT_QUICKSTART.md): existing T3 MCP, native OAuth, no bridge install.
- [Standalone MCP setup](STANDALONE.md): install once, enroll repository/CLI, HTTPS gateway and OAuth.
- [CLI/provider enrollment and live evidence](CLI_CONNECTIONS.md).
- [Provider policy and account risks](PROVIDER_POLICY.md): authentication, subscriptions, hosted use, quotas and human-only steps.
- [Remote access and network safety](NETWORK_SECURITY.md): T3 Connect vs Tailscale Serve/Funnel, public exposure, ACLs and rollback.
- [Persistent bridge administration](BRIDGE.md) and [monitoring/recovery](SUPERVISION.md).
- [Status words and payload budgets](STATUS.md): route selection, uncertain mutations and bounded reads.

## Publishers and contributors

- [PR 1 review and corrections](PR1_REVIEW.md): confirmed defects, regression coverage and remaining acceptance boundaries.

- [Remote test environment](TEST_ENVIRONMENT.md): free standard GitHub runners, package acceptance, fixture labs, cleanup and coverage limits.

- [Two Bot template sources](../community/README.md): profiles, roles, listing copy and publishing boundaries.
- [Build and distribute](DISTRIBUTION.md): CLI archive, publisher source kit, hashes and release checklist.
- [Contributor guide and directory map](../CONTRIBUTING.md).
- [T3 Tots contribution handoff](T3_TOTS_CONTRIBUTION.md): the dedicated T3 Code worker thread and its one-fix-per-PR queue.
- [Architecture](ARCHITECTURE.md), [protocol contracts](PROTOCOLS.md), [verification history and limits](VERIFICATION.md).
- [System design diagrams](SYSTEM_DESIGN.md): Mermaid overview, networking, OAuth, task lifecycle, technology inventory and interview notes.
- [Community overview diagrams](../community/overview): Excalidraw exports for introducing the two routes.
- [Legacy API-key supervisor](LEGACY_SUPERVISOR.md): optional advanced mode, separate from the Grok Bot templates.
- [Mesh research](research/MESH.md): optional future transport assessment, not a dependency.
- [CLIProxyAPI assessment](research/CLIPROXYAPI.md): why account pooling, quota failover and client cloaking are not integrated.

# Current dependency graph

Generated from relative ESM imports in `src/**/*.ts` on 2026-11-29. Package imports are intentionally excluded; the module registry covers ownership.

## Baseline numbers

| Metric | Value |
| --- | ---: |
| Source files | 63 |
| Relative import edges | 214 |
| Import cycles | 0 |
| Registered modules | 12 |
| Owned source files | 63 |
| Files with no inbound source import | 1 (`src/index.ts`) |

Before this slice there were two cycles:

- `src/managed/proxy.ts` ↔ `src/managed/runtime.ts`
- `src/connect/connection.ts` ↔ `src/connect/launcher.ts`

Both are resolved. The `managed` proxy now receives a connector function; the Connect launcher owns its public launcher type.

The first Phase 5 slice extracted `SessionStore` from `BridgeService`: owner acquisition, atomic session persistence, restart recovery and pending annotation now live behind `open/save/close`. This reduced `service.ts` from 1,076 to 986 lines and added 136 lines of focused persistence code plus four contract tests.

## Module graph

```mermaid
flowchart TD
  CLI[cli-entrypoints]
  CORE[core-contracts]
  EVID[runtime-evidence]
  LEGACY[legacy-supervisor]
  PAYLOAD[host-payload]
  BRIDGE[bridge-core]
  REG[provider-registry]
  ADAPTER[provider-adapters]
  MCP[mcp-protocol]
  T3[t3-integration]
  REMOTE[remote-access]
  MANAGED[managed-runtime]

  CLI --> BRIDGE
  CLI --> MANAGED
  CLI --> REMOTE
  CLI --> T3
  CLI --> LEGACY
  MANAGED --> BRIDGE
  MANAGED --> MCP
  MANAGED --> REMOTE
  MANAGED --> T3
  MANAGED --> REG
  BRIDGE --> CORE
  BRIDGE --> EVID
  BRIDGE --> PAYLOAD
  BRIDGE --> REG
  BRIDGE --> T3
  BRIDGE --> MCP
  REG --> CORE
  REG --> ADAPTER
  ADAPTER --> CORE
  MCP --> CORE
  MCP --> BRIDGE
  MCP --> PAYLOAD
  MCP --> T3
  PAYLOAD --> CORE
  PAYLOAD --> BRIDGE
  T3 --> CORE
  T3 --> ADAPTER
  T3 --> MCP
  T3 --> PAYLOAD
  T3 -. shared credential path .-> MANAGED
  REMOTE --> CORE
  REMOTE -. shared owner paths .-> MANAGED
  LEGACY --> CORE
  LEGACY --> EVID
  LEGACY --> ADAPTER
  LEGACY --> MCP
  LEGACY --> T3
  EVID --> CORE
```

Dashed edges are documented shared-platform exceptions, not preferred domain dependencies:

- `t3-integration` uses managed-home credential/path primitives for Connect storage.
- `remote-access` uses managed-home paths and credential protection for the remote listener.

Removing either edge requires extracting a narrow platform-security/credential-store interface and is a Phase 6 migration item, not a reason to merge the routes.

## Stable layering rules enforced now

- `core-contracts` → only `core-contracts`.
- `provider-adapters` → `core-contracts` and `provider-adapters` only.
- `bridge-core` / `mcp-protocol` → no managed installation or remote ingress.
- `src/index.ts` is never imported by source.
- No relative-import cycles.
- Every source file belongs to exactly one registered module.

## Composition-root edges

`src/index.ts`, `src/bridge/application.ts`, `src/managed/runtime.ts` and the legacy `src/application.ts` intentionally choose concrete implementations. They may import across modules; business modules may not. ADR-0002 records this decision.

## How to regenerate

```sh
npm run arch:check
```

The check uses `scripts/check-architecture.mjs`; no external graph service is required. If the rule set grows, evaluate dependency-cruiser rather than adding a second home-grown analyzer.

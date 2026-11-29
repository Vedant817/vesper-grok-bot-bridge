# ADR-0005: Preserve T3 and standalone CLI isolation

- Status: accepted
- Date: 2026-11-29
- Related: `docs/ROUTES.md`, `src/bridge/t3-provider.ts`, `src/connect`, `src/remote`

## Context

T3 already supplies an MCP server, OAuth/Connect relay, projects, threads and provider orchestration. The standalone CLI bridge supplies its own MCP server, owner enrollment, local daemon, remote listener and evidence gate.

Both use networking, OAuth and MCP, which makes code sharing tempting.

## Problem

Should T3 Connect and the standalone bridge share authentication, transport and session-control code?

## Decision

- Keep separate:
  - authentication resources and credentials;
  - MCP tool contracts (`t3_*` vs `agent_*`);
  - session identities and persistence;
  - permission boundaries;
  - transport behavior;
  - error semantics;
  - verification capabilities.
- Share only behavior with identical ownership and security semantics, such as generic endpoint validation, MCP SDK transports and redaction primitives.
- Do not introduce automatic backend switching, silent provider substitution or replay.
- The T3 route must remain usable without installing the standalone bridge.

## Alternatives

1. Merge both into one authentication/session layer.
2. Make the bridge the fallback when T3 is unavailable.
3. Duplicate all code.

## Consequences

- Positive: independent failure, security and compatibility behavior; no route confusion.
- Negative: some apparent duplication remains, especially OAuth setup and MCP transport construction.
- Follow-up: document each shared helper's ownership; do not merge outward Connect with the inward bridge server.

## Verification

- `tests/connect-*`, `tests/remote-*`, `tests/t3-*`.
- Architecture check forbids bridge/MCP imports of managed/remote composition layers.
- Route docs and capability manifests continue to identify separate resources.

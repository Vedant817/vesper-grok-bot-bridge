# ADR-0003: Provider adapters behind the Worker contract

- Status: accepted
- Date: 2026-11-29
- Related: `src/contracts.ts`, `src/bridge/provider.ts`, `src/adapters`, `docs/architecture/AUDIT.md`

## Context

ACP, Codex app-server, Claude stream-json and PTY have different transports, authentication, permissions and lifecycle details. The bridge needs a stable control plane while providers change on their own release cadence.

## Problem

How do we add or replace a provider without changing session lifecycle, routing or host payload code?

## Decision

- Providers implement the narrow `Worker` contract: start, next event, respond, steer, cancel, close, plus an optional native session ID.
- Provider discovery and worker construction belong to the provider registry (`src/bridge/provider.ts`), not to the bridge session service or MCP tools.
- Adapters must not import the bridge, managed runtime, remote ingress or CLI entrypoints.
- No automatic backend switching, silent model substitution or replay of uncertain native mutations.
- A future provider-pack format must include capability metadata and contract tests; it is not implemented until a real consumer exists.

## Consequences

- Positive: protocol churn is localized; tests can use fake wires and native fixtures.
- Negative: the `Worker` contract currently hides some provider-specific capability detail; richer features need capability negotiation, not a larger mandatory interface.
- Follow-up: add a reusable contract suite for every adapter and unify the legacy worker factory with the registry where semantics match.

## Verification

- `tests/adapters.test.ts`, `tests/native-sessions.test.ts`, `tests/native-lifecycle.test.ts`, `tests/pty-lifecycle.test.ts`.
- Architecture check forbids adapter-to-application imports.
- New adapters require: contract tests, a provider discovery path, redaction review and a live acceptance limit statement.

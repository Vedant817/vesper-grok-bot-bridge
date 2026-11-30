# ADR-0007: MCP transport profile v2

- Status: accepted for compact reads and admission; resumable stream/relay proposed
- Date: 2026-11-29
- Related: benchmark report, `src/server.ts`, `src/payload.ts`, `docs/BRIDGE.md`

## Context

MCP is the host-facing tool protocol and must remain compatible with provider-hosted clients. Benchmarks show a healthy loopback transport but a 6–10s packet-loss tail. The problem is not MCP JSON-RPC semantics; it is repeated full snapshots, 30-second long polls and lack of resumption/backpressure.

## Decision

Keep MCP and add an additive profile rather than a new protocol:

- `profile: "grok-agent-bridge/2"` in `agent_capabilities`; `contract` remains `/1`.
- Compact `agent_read`/`agent_wait` by default; `detail: "full"` is explicit.
- Summary reads omit tool `args`/`result`; `agent_timeline` is compact.
- Compact events before byte-budget clipping, including fallback conversion to an output event; explicit full reads retain full payload access.
- WAN defaults are 20 events / 6,000 characters.
- `/mcp` sessions have an idle TTL, authenticated `/healthz` counters and 429 + Retry-After.
- The loopback compatibility listener applies one configured `maxSessions` budget to HTTP and legacy SSE together; admission reserves capacity before asynchronous connection setup and releases it on close or failure. SSE keeps its existing ten-minute lifetime. This clarification was regression-tested on 2026-11-30.
- Active POST RPC responses pause idle expiration and are excluded from admission-time idle reaping. Expiry resumes after the last response finishes or closes. Passive GET event subscriptions do not suspend idle expiry.
- Edge ingress may use HTTP/2 or HTTP/3 and gzip; the bridge keeps loopback HTTP/1.1.

Proposed, not implemented:

- Resumable SSE/event stream with Last-Event-ID and replay from the session journal.
- Outbound relay for the CLI route, separate from T3 Connect.
- Client exponential backoff with jitter and a strict read-only retry policy.

## Alternatives

1. Replace MCP with a custom WebSocket/binary protocol.
2. Keep current full snapshots and long polls.
3. Move all reliability into the provider bot.

Option 1 is not adoptable by a provider-hosted MCP client without platform support. Option 2 preserves the measured tail. Option 3 cannot be controlled by this repository.

## Consequences

- Positive: backward-compatible clients keep working; large payload reduction is immediate; admission is observable.
- Negative: v2 is a profile, not a complete resumable transport; a real ingress/provider test is still required.
- Mutation retries remain forbidden; only read/idempotent calls may retry.

## Acceptance

- Compact read reduction ≥40% on fixture data and no host-visible task/worktree fields by default.
- 1% loss: read events replay from cursor after reconnect; p99 target <5s with a capable client.
- 429 includes Retry-After and active/expired counters are observable.
- No protocol fork is shipped without a compatible client implementation.

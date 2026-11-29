# Bridge benchmarks

These benchmarks exercise the real bridge HTTP/MCP stack with a disposable repository and the fake ACP fixture. They do not use a provider account or touch an installed bridge.

## Prerequisites

- Node.js 22+ and built `dist`: `npm run build`
- [k6](https://k6.io/) on `PATH` (or set `K6_BIN`)
- [Toxiproxy 2.13+](https://github.com/Shopify/toxiproxy) for weak-network scenarios:
  - Download `toxiproxy-server-windows-amd64.exe` (Windows) or the matching release for your OS.
  - Point `TOXIPROXY_BIN` at the executable. The harness starts it on `127.0.0.1:18474`.

## Run

```sh
# Transport scenarios; weak-network scenarios need TOXIPROXY_BIN
npm run bench

# One scenario
npm run bench -- baseline

# Session lifecycle benchmark
npm run bench:session
SESSIONS=6 CONCURRENCY=6 npm run bench:session

# Compact-read payload measurement
npm run bench:payload

# Disposable provider conformance matrix (ACP v1/v2 + real CLI probes)
npm run conformance:providers

# Local MCP connection lab (Streamable HTTP, legacy SSE, auth, health)
npm run connection:lab
```

The harness writes per-scenario JSON and k6 summaries under `bench/results/<timestamp>/`. Those files are ignored by Git; copy the selected metrics into `docs/benchmarks/results/` for a reviewed report.

## Scenarios

| Name | Load | Condition |
| --- | --- | --- |
| `baseline` | 10 VUs, 20s, one session per VU | Direct loopback |
| `handshake` | 100 VUs, one initialize each | Admission/limit behavior |
| `latency` | 8 VUs, 20s | 150ms ± 50ms each direction |
| `bandwidth` | 8 VUs, 20s | 64 KB/s each direction |
| `loss` | 8 VUs, 20s, reconnect on failure | 5% chunk loss each direction |
| `loss1` | 8 VUs, 20s, reconnect on failure | 1% chunk loss each direction |
| `loss1-backoff` | 8 VUs, 20s, backoff on failure | 1% chunk loss, client policy experiment |

The MCP workload initializes a Streamable HTTP session, sends `notifications/initialized`, then repeatedly calls `agent_capabilities` over the same session. The reconnect mode reinitializes on a failed tool call, which is the relevant read-only recovery path.

## Limits

- Loopback only; no TLS, OAuth, ingress proxy or tunnel.
- Synthetic k6 client; no native Grok Bot/MCP host behavior.
- Fake ACP provider; no real Codex/Claude/provider execution.
- Toxiproxy `packet_loss` drops chunks, not individual IP packets.
- Session benchmark creates real worktrees and fake provider children; it is not a distributed load test.
- Results are host-specific. Re-run on the target host before making capacity claims.

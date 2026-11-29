# Vesper bridge benchmark report — 2026-11-29

## Scope

This is a load and weak-network baseline for the real bridge HTTP/MCP stack, using a disposable repository and the fake ACP provider. It measures:

- MCP initialize + Streamable HTTP session behavior.
- Repeated `agent_capabilities` tool calls over a reused MCP session.
- Admission behavior under a handshake burst.
- Latency/jitter, bandwidth limits and packet loss using Toxiproxy.
- Fake-session start/cancel lifecycle through the real worktree/provider path.

It does **not** measure a real provider account, TLS, OAuth, ingress, tunnel, SSE long-polling or a real Grok Bot client.

## Environment

| Item | Value |
| --- | --- |
| Host | Windows, x64 |
| Node.js | v22.23.3 |
| Bridge | `dist/index.js bridge-http`, commit `0099ef0` + benchmark harness |
| Load generator | k6 v2.3.0 |
| Network conditioner | Toxiproxy 2.13.0 (Go), loopback |
| Provider | `tests/fixtures/acp-agent.mjs` |
| State/repository | Disposable temp Git repository and state directory |
| Workload | 10/8 VUs, 20s; each VU initializes once and reuses one MCP session |
| Tool | `agent_capabilities` (read-only, small response) |

Selected metrics are in [results/2026-11-29/metrics.json](results/2026-11-29/metrics.json). Full per-scenario harness output stays under the ignored `bench/results/` directory.

## Results

### Transport and admission

| Scenario | Load | Requests | Throughput | Failed | p50 | p95 | p99 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `baseline` | 10 VUs, 20s, direct | 26,202 | **1,303 req/s** | **0%** | 7.8ms | **11.7ms** | 14.3ms |
| `handshake` | 100 VUs, one initialize each | 116 | 709 req/s | **72.4%** | 134.5ms | 147.9ms | 148.9ms |
| `latency` | 8 VUs, 20s, 150ms ± 50ms each way | 524 | 25 req/s | 0% | 317.0ms | **375.0ms** | 387.3ms |
| `bandwidth` | 8 VUs, 20s, 64 KB/s each way | 4,976 | 247 req/s | 0% | 31.9ms | **34.4ms** | 36.5ms |

The baseline is not transport-bound on this host: 10 concurrent MCP sessions sustained ~1.3k tool calls/s with sub-12ms p95 and zero failed requests. The bridge process used ~304 MB RSS after 26k calls and ~24 CPU-seconds over the 20s run; this is a snapshot, not a memory-leak conclusion.

The handshake burst is an admission test, not a normal client workload. The server allows **16 live MCP sessions**; 100 simultaneous initializations produced **84 rejections (429)**. That is intentional backpressure, but there is no short-lived idle reaper for a client that disappears without `DELETE`, so dead sessions can occupy capacity for up to the current one-hour timer.

### Packet loss and reconnect

Each VU reinitializes after a failed tool call, using the safe read-only recovery path.

| Scenario | Requests | Throughput | Failed | p50 | p95 | p99 | Reconnects | Init failures |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `loss1` — 1% chunk loss each way | 719 | 57.5 req/s | **3.34%** | 3.8ms | 13.3ms | **6.01s** | 16 | 16 |
| `loss` — 5% chunk loss each way | 122 | 3.8 req/s | **21.3%** | 6.9ms | **9.99s** | 9.99s | 14 | 15 |

The median stays fast because most requests avoid a dropped chunk; the tail is the problem. TCP/HTTP reports `unexpected EOF`, `connection reset` and request timeouts. The server is not returning application errors; the client loses the HTTP/1.1 connection and has to reinitialize. Immediate reinitialization recovers many calls but does not hide the 6–10s tail.

**This is the main weak-network finding:** the bridge core is responsive, but the client/session recovery policy is not robust enough for 1–5% chunk loss. A production client needs bounded exponential backoff with jitter, explicit reinitialization on 404/transport failure, and retry only for idempotent reads. Mutation retries must remain forbidden because the bridge deliberately does not replay uncertain native submissions.

### Session lifecycle

| Mode | Sessions | Start avg | Start p50 | Start p95 | Cancel p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sequential | 6 | 221.6ms | 213.7ms | 238.4ms | 27.7ms |
| Burst (6 concurrent) | 6 | 817.7ms | 707.6ms | 1,370.7ms | 29.9ms |

Session start includes a fresh Git worktree, provider child startup and durable persistence. It is serialized by `startTail`; a six-session burst queues work and raises p95 to ~1.37s, while cancellation remains fast. This is acceptable for a single-owner local bridge but should be documented as a burst limit.

## Decisions

1. **Do not rewrite the bridge core in Rust, C or Go.** The evidence does not justify it. Node/Express/MCP sustained ~1.3k calls/s at sub-12ms p95; the packet-loss tail is transport and client-recovery behavior, not an event-loop/CPU bottleneck. Toxiproxy (Go) is the right low-level **test harness**, not a production replacement.
2. **Treat the 16-session cap as admission control, not a bug.** Improve the surrounding behavior: short idle reaper, `Retry-After` on 429, explicit session deletion, and metrics.
3. **Fix weak-network behavior primarily in the MCP client.** Add backoff/jitter and a read-only retry policy. Do not auto-retry `agent_start`, `agent_followup`, `agent_respond`, `agent_finish` or other mutations after an uncertain outcome.
4. **Keep TLS/HTTP/2/gateway decisions at the ingress layer.** Re-test with a real HTTPS proxy/tunnel and a real provider before considering transport changes.
5. **Do not add a persistent benchmark server to production.** The harness is disposable and loopback-only.

## Prioritized improvements

| Priority | Improvement | Why |
| --- | --- | --- |
| P0 | Add idle-session reaping and `Retry-After` to the MCP HTTP listener. | Prevents abandoned/weak-network sessions from exhausting the 16-slot cap for an hour. |
| P0 | Add client exponential backoff + jitter and idempotent-read retry. | Converts 1–5% loss from 6–10s tails/21% failures into bounded recovery. |
| P1 | Add counters for active sessions, 429s, initialization failures, reconnects and request duration. | Makes weak-network incidents visible without reproducing k6. |
| P1 | Add a k6/Toxiproxy nightly job with the baseline and `loss1` thresholds. | Prevents transport/regression drift; keep it out of every PR unless fast. |
| P2 | Benchmark 12KB `agent_read` pages and legacy SSE under latency/loss. | Current workload uses small capability responses; payload size matters. |
| P2 | Test a real HTTPS ingress/tunnel and a real provider. | Loopback and fake ACP cannot certify production networking or provider behavior. |
| P3 | Evaluate HTTP/2 or a dedicated edge proxy only if real ingress measurements show a need. | No current evidence supports changing the application transport. |

## Reproduction

```sh
npm run build

# Direct baseline and weak-network scenarios; requires k6
TOXIPROXY_BIN=/path/to/toxiproxy-server node bench/run.mjs baseline latency bandwidth loss loss1

# Session lifecycle
SESSIONS=6 CONCURRENCY=1 node bench/session.mjs
SESSIONS=6 CONCURRENCY=6 node bench/session.mjs
```

The harness creates a disposable repository and provider config, so it does not touch an installed bridge or provider login.

## Limits

- Windows host and loopback only; no TLS, OAuth, ingress or tunnel.
- Synthetic k6 client; not a native Grok Bot/Claude/Codex MCP client.
- Fake ACP provider; no real inference or account quota.
- Toxiproxy `packet_loss` drops chunks, not IP packets; 5% is a stress condition, not a typical access-network loss rate.
- Baseline RSS is a single post-run snapshot, not a leak profile.
- The combined all-scenario run was stopped after the lossy scenario; the table uses completed per-scenario harness runs from the same host and build. The selected summaries are committed, raw logs remain ignored.

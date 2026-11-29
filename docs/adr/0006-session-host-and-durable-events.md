# ADR-0006: Local session host and durable event journal

- Status: proposed, not implemented
- Date: 2026-11-29
- Related: benchmark report, `src/bridge/service.ts`, `src/bridge/session-store.ts`

## Context

The bridge currently owns the native CLI child process. A bridge restart marks live sessions interrupted even though the bot can reconnect. The benchmark's local session start is ~222ms; packet-loss failures are on the WAN hop, but persistence across bridge restarts is still a separate reliability gap.

## Problem

How can a provider-hosted bot keep a conversation with a local CLI across bridge restarts, upgrades and long disconnects?

## Decision

Move native process ownership to a local **session host**:

- One owner-local host daemon owns native CLI processes.
- The host writes an append-only event journal with monotonic cursors.
- The bridge becomes a control-plane client; it can reconnect and replay from a cursor.
- The host exposes local authenticated IPC only; the bot never talks to it directly.
- Worktree creation/verification can remain in the bridge initially, or move with explicit ownership records.

## Alternatives

1. Keep process ownership in the bridge and rely only on native resume.
2. Put the host in the cloud/edge relay.
3. Use a database-backed distributed worker service.

Option 1 cannot survive a bridge restart. Option 2 moves OS process ownership away from the owner machine. Option 3 is disproportionate for a single-owner local bridge.

## Consequences

- Positive: bridge restarts/upgrades do not kill live CLI work; event replay is cursor-based; backpressure and heartbeat have a clear owner.
- Negative: new process lifecycle, IPC authentication, journal retention and reconciliation semantics.
- The T3 route remains separate; T3 already owns its process/session model.

## Acceptance

- Bridge restart while a CLI session is live reconnects to the same native process.
- Event replay after a cursor is idempotent and bounded.
- Uncertain mutations remain non-replayable.
- Host crash/restart is distinguishable from a client disconnect.
- Windows and POSIX local IPC are tested separately.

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

## ACP v2 requirements

The host must be protocol-version aware, not assume ACP v1 prompt semantics:

- Store the negotiated `protocolVersion` per session and pass it through reconnect.
- For v2, a `session/prompt` response means the message was inserted; it does not end the turn. Completion and failure come from an idle `state_update` with a stop reason.
- Preserve native `messageId`, prompt `idempotencyKey`, entity IDs and `replay_complete` markers. Do not equate the bridge request ID with the native idempotency key.
- A resume must use `session/resume` plus the requested replay cursor for v2; `session/load` remains v1-only.
- Journal child-session/subagent updates and the `background` snapshot, or explicitly mark them unsupported for the host contract.
- Do not infer success from prompt acknowledgement, and do not replay a prompt whose native key retention is unknown.

The current bridge adapter supports v1 by default and v2 as an explicit provider configuration; the host contract must carry that version explicitly rather than silently converting messages.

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

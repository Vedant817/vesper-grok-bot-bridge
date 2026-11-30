# ADR-0002: Explicit composition roots

- Status: accepted
- Date: 2026-11-29
- Related: `src/index.ts`, `src/bridge/application.ts`, `src/managed/runtime.ts`, `src/application.ts`

## Context

Several modules construct concrete dependencies:

- `src/index.ts` routes every executable command.
- `src/bridge/application.ts` builds the bridge service, provider registry, router and T3 spawner.
- `src/managed/runtime.ts` builds the managed daemon, bridge, remote listener and stdio proxy.
- `src/application.ts` builds the legacy supervisor and worker adapters.

These are legitimate composition roots, but their current size and cross-layer imports obscure ownership.

## Problem

Where should concrete construction live, and how do we prevent business modules from constructing unrelated infrastructure?

## Decision

- Composition roots may import concrete modules and choose adapter implementations.
- Business/domain modules must not import CLI, managed installation or remote ingress.
- The executable entrypoint remains the only place that parses process arguments and exits the process.
- Provider construction is owned by the provider registry; composition roots call the registry rather than duplicating adapter switches where practical.
- Legacy `src/application.ts` remains a separate composition mode until a shared worker-factory contract is proven by tests.

## Alternatives

1. Let each module construct its own dependencies (hidden coupling).
2. Use a full DI container (unnecessary for this size).
3. Move all construction into one giant bootstrap (already a problem).

## Consequences

- Positive: explicit dependency choices, easier testing with fakes, clear ownership.
- Negative: composition roots stay larger than pure domain modules; they must be kept free of business rules.
- Follow-up: extract command handlers from `src/index.ts` and the legacy worker switch behind small factories.

## Verification

- Architecture check forbids core/adapter imports of composition layers.
- New commands must be added through a handler module, not by growing `index.ts` inline logic.
- Provider construction changes require adapter contract tests.

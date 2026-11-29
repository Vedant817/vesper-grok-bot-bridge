# ADR-0001: Modular monolith before workspaces

- Status: accepted
- Date: 2026-11-29
- Owners: maintainers
- Related: `MODULES.yaml`, `docs/architecture/AUDIT.md`, `docs/architecture/PORTABILITY.md`

## Context

The repository contains 62 TypeScript source files, one npm package, two binaries and one `dist` tree. The brief asks for modularity, portability and independent testability, and suggests a library-first workspace layout as a possibility.

The current code already has real seams (`Worker`, provider registry, MCP server, worktree/verifier, managed runtime), but it also has a large `BridgeService`, a large executable entrypoint and several composition-root cross-layer imports.

## Problem

Should the repository be split into npm workspaces/packages now?

## Alternatives

1. **Immediate workspace split** into `packages/contracts`, `packages/orchestration`, `packages/providers`, etc.
2. **Single package with internal module ownership**, documented in `MODULES.yaml`, plus enforcement and migration slices.
3. **No change** and rely on folder conventions.

## Decision

Use option 2. Keep one npm package and one distribution for now. Register internal modules, enforce dependency direction and cycles, and extract packages only when a real consumer or release-cadence requirement exists.

## Rationale

- One package keeps installation, versioning and the managed runtime simple.
- A workspace split would add build/link/publish complexity without a demonstrated external consumer.
- The highest-value problems are internal coupling and lifecycle ownership, not the absence of workspaces.
- The module registry and architecture checks make a later extraction reversible and reviewable.

## Consequences

- Positive: no packaging migration risk; module boundaries become explicit; extraction can be incremental.
- Negative: module boundaries are enforced by scripts rather than package manager isolation.
- Follow-up: add a packaged consumer test before any package is advertised as portable.

## Migration implications

Any future split must preserve the root exports, binary names, configuration formats and CLI behavior. Each extracted package requires an ADR, a consumer test and a compatibility plan.

## Verification

- `npm run arch:check` validates module coverage and cycles.
- `npm pack --dry-run` continues to produce one artifact.
- Full test suite and packaged consumer test remain required before a package split.

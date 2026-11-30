# ADR-0004: Lightweight architecture enforcement

- Status: accepted
- Date: 2026-11-29
- Related: `scripts/check-architecture.mjs`, `.github/workflows/ci.yml`, `MODULES.yaml`

## Context

The repository had no automated cycle, ownership or layer checks. Dependency-cruiser and Knip were evaluated, but the current source is small enough for a focused, auditable import scan with no additional analysis dependency.

## Problem

How do we prevent new cycles and boundary regressions without adding a large toolchain or failing on existing intentional composition imports?

## Decision

- Use `scripts/check-architecture.mjs` to:
  - parse `MODULES.yaml` and ensure every source file belongs to exactly one module;
  - validate `UPSTREAM.yaml` structure and declared local paths;
  - build the relative-import graph and fail on cycles;
  - forbid source imports of `src/index.ts`, tests and `dist`;
  - forbid `core-contracts` from importing application layers;
  - forbid `provider-adapters` from importing non-core modules;
  - forbid `bridge-core`/`mcp-protocol` from importing managed installation or remote ingress.
- Run it in CI and in `npm run check`.
- Keep module `allowed_dependencies` as review guidance until the remaining composition exceptions are resolved; enforce the stable file-level rules now.

## Alternatives

1. Dependency-cruiser with a large rule file.
2. Knip for unused files/exports.
3. No enforcement.

Dependency-cruiser remains a valid future upgrade if the rule set outgrows this script. Knip is deferred until public/dynamic entrypoints are mapped, because its unused-export findings would be noisy and potentially destructive here.

## Consequences

- Positive: zero cycles and stable layer direction are enforced; the check is fast and has no runtime dependency.
- Negative: the custom parser handles only relative ESM imports; package imports and dynamic imports are not analyzed.
- Follow-up: add module-edge exceptions explicitly; add a packaged-consumer check; revisit dependency-cruiser/Knip when justified.

## Verification

```sh
npm run arch:check
```

CI runs the same command before build and tests.

---
name: architecture-governance
description: Use when changing module boundaries, dependency direction, public interfaces or cross-cutting architecture in the Vesper bridge.
---

# Architecture governance

## When to use

- Adding a module, adapter, connector or executable command.
- Moving code between folders or changing imports across a module boundary.
- Reviewing a change for cycles, coupling or duplicate ownership.
- Updating `MODULES.yaml`, ADRs or architecture checks.

## Do not use

- For a localized bug fix that does not change a boundary (use the normal test loop).
- To justify a big-bang rewrite or a package split without a consumer and an ADR.

## Workflow

1. Read `CONTEXT.md`, `MODULES.yaml`, `docs/architecture/AUDIT.md` and the relevant ADR.
2. Identify the owner module and its public interface.
3. Check whether the capability already exists in another module.
4. State the dependency edge you are adding or removing and why it is allowed.
5. Make the smallest change; keep composition roots free of business rules.
6. Run `npm run arch:check` before broader tests.
7. Update the registry/ADR when ownership or a stable interface changes.

## Boundaries

- Core and runtime-evidence code must not import application layers.
- Provider adapters must not import the bridge, Connect, managed runtime or remote ingress.
- T3 outward Connect and the inward bridge MCP server remain separate.
- No automatic backend switching, silent provider/model substitution or uncertain replay.
- No cycles.

## Required checks

```sh
npm run lint
npm run arch:check
npm test
npm run build
```

## Completion criteria

- Owner module is registered.
- No new cycle or forbidden edge.
- Public compatibility is preserved or migrated by an ADR.
- Tests and exact results are reported.

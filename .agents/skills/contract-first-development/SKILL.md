---
name: contract-first-development
description: Use when defining or changing TypeScript interfaces, schemas, MCP tools, provider events or compatibility rules.
---

# Contract-first development

## When to use

- Adding a public type, MCP tool, provider event, config field or protocol boundary.
- Changing an existing contract or error semantic.
- Building a reusable contract test.

## Do not use

- To expose internals for convenience.
- To change an external protocol by guessing its method or payload.

## Workflow

1. Write the contract in one owning module; document input, output, errors, ordering and lifecycle.
2. Add a schema or validator at the trust boundary (owner config, MCP input, native event).
3. Add contract tests: valid, invalid, boundary, timeout/cancel and version/shape mismatch.
4. Keep adapters conforming to the contract, not the reverse.
5. Preserve backward compatibility or add a migration/ADR.
6. Update `CONTEXT.md`, `MODULES.yaml` and relevant docs.

## Rules

- A contract is more than a type signature: include invariants, errors and ordering.
- Do not make a provider capability mandatory for every adapter.
- Use capability flags for optional behavior.
- Bounded, redacted summaries are not raw protocol payloads.
- A success boolean from a model/worker is not an authorization or verification decision.

## Required checks

- Type-level compile and schema tests.
- Negative-path tests.
- Adapter contract suite where applicable.
- `npm run arch:check`.

## Completion criteria

The contract has one owner, all implementations are tested against it, and compatibility/migration is documented.

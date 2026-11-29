---
name: provider-development
description: Use when adding or changing an ACP, Codex, Claude or PTY coding-agent adapter in the Vesper bridge.
---

# Provider development

## When to use

- Adding a provider or protocol.
- Changing worker lifecycle, event normalization, permissions or cancellation.
- Adding provider discovery, model validation or capability metadata.

## Do not use

- To add a provider by editing `BridgeService`, routing or MCP tools directly.
- To add automatic fallback, account pooling or subscription proxying.

## Workflow

1. Read `MODULES.yaml`, ADR-0003 and the existing `Worker` contract.
2. Define the provider's transport, authentication, session identity, event vocabulary, permission model and cancellation semantics.
3. Implement an adapter behind `Worker`; keep provider-specific imports inside the adapter or provider registry.
4. Add discovery and exact model validation; empty catalogs mean native validation, never implicit substitution.
5. Add fixture tests for start, events, permission/question, cancellation, close and malformed input.
6. Add a real-provider acceptance note with authentication/quota limits.
7. Update `MODULES.yaml`, `UPSTREAM.yaml` and provider docs.

## Rules

- A completed tool call is evidence, not approval or success.
- Never invent method names or silently downgrade a protocol.
- Keep raw provider payloads out of host payloads; emit bounded, redacted summaries.
- Do not claim a provider is supported without a live acceptance result for that provider/version.

## Required checks

```sh
npm run lint
npm run arch:check
npx vitest run tests/adapters.test.ts tests/native-sessions.test.ts tests/native-lifecycle.test.ts
npm test
```

## Completion criteria

Adapter contract tests pass, discovery is exact, security boundaries are reviewed, and live limitations are stated.

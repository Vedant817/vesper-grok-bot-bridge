---
name: feature-integration
description: Use when adding a new feature or capability and deciding which existing module should own it.
---

# Feature integration

## When to use

- A new tool, command, provider option, connector, evidence rule or host view is proposed.
- A feature request overlaps an existing capability.

## Do not use

- To create a new module/folder before checking ownership.
- To bundle unrelated capabilities because they share a UI or protocol.

## Workflow

1. Search `MODULES.yaml`, `CONTEXT.md` and the source for an existing owner.
2. Write the user-facing behavior and trust boundary.
3. Decide whether the feature is a new use of an existing interface or a genuinely new capability.
4. Prefer extending the owner's public interface; do not duplicate config, persistence or security rules.
5. Add tests at the new behavior boundary and preserve existing contracts.
6. Update the registry, docs and route/tool capability manifest.
7. If two modules now own the same rule, stop and resolve ownership before proceeding.

## Overlap checks

- Same config field or default in two schemas.
- Two ways to start/resume/stop the same session.
- Two permission or redaction implementations.
- Two host representations of the same state.
- Two provider registries or adapter factories.

## Required checks

```sh
npm run lint
npm run arch:check
npm test
```

## Completion criteria

One owner, one public contract, no duplicate rules, and documentation/registry updated.

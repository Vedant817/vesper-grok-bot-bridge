---
name: upstream-integration
description: Use when adapting, vendoring or referencing external code, protocols or repositories in the Vesper bridge.
---

# Upstream integration

## When to use

- Adding code or behavior based on T3, ACP, Codex, Claude, MCP or another external project.
- Updating an existing integration or changing its compatibility assumptions.
- Auditing license, attribution or update strategy.

## Do not use

- To copy code without a verified license.
- To record a guessed commit, source path or license.
- To merge an upstream implementation across unrelated local modules.

## Workflow

1. Identify the integration type: package dependency, vendored code, adapted code, protocol reference or independent implementation.
2. Record the source repository, revision, original paths, license, local destination, modifications and tests in `UPSTREAM.yaml`.
3. Verify license compatibility and required notices before adapting code.
4. Keep the upstream surface behind a local adapter/anti-corruption layer where practical.
5. Add compatibility tests for the local boundary, not the upstream internals.
6. Define an update strategy and review date.
7. If provenance/license is unresolved, mark it unknown and document the investigation.

## Rules

- No invented provenance.
- Preserve copyright and attribution notices.
- T3/ACP/Codex/Claude contract changes require a reviewed local adapter change, not a silent behavior change.
- An upstream update must be independently testable and reversible.

## Required checks

```sh
npm run lint
npm run arch:check
npm test
```

## Completion criteria

`UPSTREAM.yaml` is updated, local tests cover the boundary, and unresolved risks are reported.

---
name: portable-module-design
description: Use when designing a capability that may be reused outside the Vesper bridge, or deciding whether to extract a package.
---

# Portable module design

## When to use

- A capability may be consumed by another repository or application.
- You are defining a public interface for worktree/evidence, provider adapters, payload budgets or Connect.
- You are considering an npm package, subpath export or workspace.

## Do not use

- To create a package merely because a folder is large.
- To publish security policy, owner credentials or managed-home assumptions as a generic library.

## Workflow

1. Identify the real consumer and its lifecycle. If none exists, keep the module internal.
2. Write the smallest interface the consumer needs, including error modes and configuration.
3. Keep implementation details private; do not expose provider internals or managed paths.
4. Add characterization tests at current call sites before moving code.
5. Extract behind a facade; replace internal imports with the public entrypoint.
6. Package the tarball and run an isolated consumer test from outside the repository.
7. Record the public surface, compatibility and ownership in `MODULES.yaml`.

## Extraction gate

Extract only when reuse, dependency isolation, distribution or test setup genuinely improves. The current repository is a single package; a workspace split requires ADR-0001 to be revisited with evidence.

## Required checks

- Tarball installed in a disposable directory.
- Import through documented entrypoints only.
- Different working directory.
- Mock and real dependency paths where applicable.
- Windows and Linux consumer CI.
- No repository-relative assets or undeclared dependencies.

## Prohibited

- Claiming portability from source imports alone.
- Publishing before license/provenance review.
- Exporting internals because they are convenient today.
- Adding a package that owns no clear responsibility.

## Completion criteria

`docs/architecture/PORTABILITY.md` reflects the new status and the consumer test is recorded with exact evidence.

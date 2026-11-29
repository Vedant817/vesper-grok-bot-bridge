---
name: module-extraction
description: Use when extracting a capability from the Vesper monolith into a deeper internal module or a separate package without changing behavior.
---

# Module extraction

## When to use

- A module has a clear owner and a stable interface but its implementation is tangled with callers.
- A second consumer justifies a package or subpath export.
- You need to move code while preserving behavior and compatibility.

## Do not use

- For a speculative package split.
- To move and redesign in one step.
- To delete public entrypoints because a static analyzer marks them unused.

## Workflow

1. Capture current behavior with characterization tests at the call sites.
2. Write the target public interface and its error/ordering/config semantics.
3. Add the new module/facade and delegate; do not move unrelated code.
4. Replace internal imports with the public entrypoint.
5. Keep the old entrypoint as a compatibility re-export when required.
6. Run focused tests, then `npm run arch:check`, then the full suite.
7. Add a package consumer test if extracting a package.
8. Update `MODULES.yaml`, ADR and portability docs.

## Deletion test

If deleting the new module would make complexity vanish, it was a pass-through; keep the behavior where it was. If complexity reappears across callers, the module is earning its keep.

## Required checks

- Focused characterization tests pass before and after.
- No cycles or forbidden imports.
- Public commands/exports/config unchanged.
- Full test/build/package dry-run.

## Completion criteria

The owner is explicit, the interface is documented, behavior is unchanged, and extraction/rollback is reversible.

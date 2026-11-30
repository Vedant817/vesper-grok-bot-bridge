---
name: architecture-regression-review
description: Use when reviewing a diff for coupling, duplication, boundary violations, compatibility regressions or missing evidence.
---

# Architecture regression review

## Review checklist

- Does the change belong to the owning module in `MODULES.yaml`?
- Does it duplicate an existing implementation, config schema or security rule?
- Did it add a cycle, a core/adapter violation or an undeclared boundary?
- Did it change a public export, binary command, config format or route behavior?
- Did it weaken a test, redaction rule, permission check or finish gate?
- Did it add external code without `UPSTREAM.yaml` provenance and license review?
- Are provider-specific details confined to an adapter?
- Are resource cleanup, cancellation and error paths covered?
- Is the evidence claim backed by an executed command?

## Commands

```sh
npm run lint
npm run arch:check
npm test
npm run build
npm pack --dry-run
```

Run focused tests first when the full suite is expensive. Report exact counts and any environment-specific failures.

## Severity

- **Critical**: security bypass, credential exposure, data loss, uncertain replay, broken auth.
- **High**: cycle, public compatibility break, duplicated ownership, lost recovery behavior.
- **Medium**: coupling, missing contract test, portability claim without evidence.
- **Low**: naming, documentation drift, local cleanup.

Critical and high findings block integration. Medium findings require a documented follow-up or an ADR.

## Output

List findings by severity with file paths and symbols, then the evidence commands and remaining limits. Do not approve based only on a green unit test when the change affects lifecycle, permissions or external protocols.

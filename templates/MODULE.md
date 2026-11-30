# Module: <id>

## Registry entry

Add to `MODULES.yaml`:

- `id`
- `purpose`
- `public` entrypoints
- `paths`
- `allowed_dependencies`
- `platforms`
- `configuration`
- `state`
- `lifecycle`
- `tests`
- `distribution`
- `extraction`
- `upstream`

## Purpose

What responsibility does this module own? What does it explicitly not own?

## Public interface

| Symbol | Input | Output | Errors | Ordering/lifecycle |
| --- | --- | --- | --- | --- |
| | | | | |

State the invariants a caller must know: trust level, ownership, cancellation, timeout and cleanup.

## Private implementation

Paths and key types. Explain why they are private.

## Dependencies

Allowed module edges and why. For every edge, confirm it does not create a module or import cycle.

## Trust boundary

What is trusted owner configuration, what is untrusted input, and what does the module refuse to do?

## Tests

- Unit:
- Integration:
- Contract:
- Negative/security:
- Portability/consumer:

## Extraction assessment

Would this module be usable outside the repository? If yes, what is the consumer, package surface, compatibility policy and tarball test? If no, keep it internal.

## Completion checklist

- [ ] `MODULES.yaml` updated
- [ ] `npm run lint`
- [ ] `npm run arch:check`
- [ ] Focused tests
- [ ] `npm test`
- [ ] `npm run build`
- [ ] Docs/ADR updated
- [ ] No public compatibility break, or migration documented

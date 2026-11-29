# Reusable architecture templates

These are lightweight, review-oriented templates. They do not generate code automatically and do not force a module layout. Copy the relevant template, fill every section, and delete guidance that does not apply.

| Template | Use |
| --- | --- |
| [MODULE.md](MODULE.md) | Register a new internal capability in `MODULES.yaml` and document its interface. |
| [PROVIDER.md](PROVIDER.md) | Add or replace a coding-agent adapter. |
| [CONNECTOR.md](CONNECTOR.md) | Add a transport/authentication/connection capability. |
| [PROTOCOL_ADAPTER.md](PROTOCOL_ADAPTER.md) | Wrap an external protocol behind a local anti-corruption layer. |

## Rules

- The template is a checklist, not an excuse to add a package.
- Every new module must be owned in `MODULES.yaml` and pass `npm run arch:check`.
- Every external source must be recorded in `UPSTREAM.yaml`.
- Every new public surface needs a compatibility note and tests.
- Every security-relevant behavior needs an explicit trust-boundary statement.

# Portability and extraction guide

This document defines what "portable" means here and what evidence is required before making that claim. It is deliberately stricter than folder organization.

## Current status

| Capability | Current package surface | Independently consumable? | Evidence |
| --- | --- | --- | --- |
| Root library | `"."` export from `dist/index.js` | Partially; root exports are available | `package.json` exports, TypeScript declarations |
| Provider adapters | Root re-exports (`AcpWorker`, `CodexWorker`, `T3Worker`, `PtyWorker`) | Source-level only | `tests/adapters.test.ts` |
| Worktree/verification | Root exports (`createWorktree`, `changes`) | Source-level only | `tests/core.test.ts` |
| Bridge service | Root export (`BridgeService`, `bridgeApplication`) | Source-level only; coupled to filesystem ownership and owner config | `tests/bridge.test.ts` |
| Managed runtime | CLI commands only | No | `tests/managed-*` |
| Remote/OAuth | CLI and embedded daemon | No | `tests/remote-*` |
| Community/Bot templates | Documentation archives | N/A | `scripts/package-community.mjs` |

**No package is currently claimed portable.** There is no isolated consumer project, no installed-artifact test, and no subpath export contract beyond the root.

## Extraction criteria

Extract a module into a separate package only when all of the following are true:

1. A real consumer exists outside this repository, or a second in-repository application needs the same behavior with a different lifecycle.
2. The module's public interface can be expressed without importing application composition, CLI presentation, managed home paths or provider-specific internals.
3. The extraction reduces dependency weight, release coupling or test setup for at least one consumer.
4. The package can be built and tested independently with only its declared dependencies.
5. Security ownership is clear: credentials, owner approval and executable configuration do not become ambient package behavior.
6. A compatibility/versioning policy is documented (semver, API surface and deprecation window).

If those conditions are not met, keep the module internal and deepen its interface instead.

## Candidate order

| Candidate | Why it may be portable | Why it is not extracted yet |
| --- | --- | --- |
| `runtime-evidence` (worktree, verifier, change fingerprint) | Useful to any coding-agent orchestrator; interface is relatively small. | It still depends on repo conventions and verifier trust assumptions; no external consumer. |
| `provider-adapters` / provider packs | Protocol churn is the main maintenance cost; adapters have a narrow `Worker` contract. | Need a contract test suite and a versioned provider-pack format first. |
| `t3-integration` Connect enrollment | OAuth/launcher logic is reusable. | It is deliberately separate from the inward bridge; extracting it must not merge the two routes. |
| `managed-runtime` platform security | DPAPI/ACL/autostart could serve other local daemons. | Windows-specific code is not equally tested on POSIX; owner-home assumptions are strong. |
| `host-payload` budgets | Small, testable, protocol-neutral. | It currently imports bridge types; first separate the host-view contract. |

## Required consumer test

Before claiming portability for a package:

1. Run `npm pack` and install the tarball into a disposable directory outside the monorepo.
2. Import only through documented public entrypoints.
3. Exercise the capability with mock infrastructure and with its real local dependency where applicable.
4. Run from a different working directory.
5. Confirm no repository-relative assets, source files or undeclared dependencies are required.
6. Record the exact tarball hash, Node version, OS and command output in `docs/VERIFICATION.md`.
7. Add a CI job that repeats the consumer test on Linux and Windows.

A source-import test inside this repository is not sufficient evidence.

## Extraction procedure

1. Write/refresh characterization tests at the current call sites.
2. Define the smallest public interface the consumer actually needs.
3. Move implementation behind that interface without changing behavior.
4. Replace internal imports with the new public entrypoint.
5. Add an architecture rule that forbids importing the package's internals from the rest of the repository.
6. Package, install and run the consumer test from the tarball.
7. Document ownership, configuration, lifecycle, security and compatibility in `MODULES.yaml`.
8. Only then publish or advertise the package.

## Repository layout decision

The current single-package layout is intentional. A future `packages/` workspace is justified only when the consumer test above exists for at least one module and the release cadence genuinely differs. Creating workspaces now would add build, linking, versioning and publishing complexity without demonstrated reuse.

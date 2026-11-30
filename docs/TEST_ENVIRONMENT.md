# Remote test environment

The community test environment uses standard GitHub-hosted runners. No new sandbox vendor, paid plan, provider account or public bridge deployment is required. Standard runner compute for public repositories is free under [GitHub's billing rules](https://docs.github.com/en/billing/concepts/product-billing/github-actions); artifact/cache storage and other runner classes have separate limits.

## What runs remotely

The `Verify` workflow in `.github/workflows/ci.yml` runs on pushes and pull requests:

- Four regression jobs: Ubuntu and Windows, each on Node 22 and 24. These run types, architecture checks, build, the full serial test suite, dependency audit and package dry-run.
- Two community acceptance jobs: Ubuntu and Windows on Node 24. These install a newly packed archive into a disposable npm prefix and managed home, then run the HTTP/SSE lab and ACP v1/v2 fixture conformance. Labs run even if the package acceptance step fails, unless the workflow was cancelled.

Jobs have bounded timeouts and read-only repository permissions. They need no repository secrets. Failed assertions remain failures; no startup test is skipped to make the matrix green. The workflow also supports manual dispatch once that workflow definition is available on the default branch.

## Package acceptance

Contributors can reproduce it from a checkout with Node.js and Git:

```sh
npm ci
npm run test:package
```

The harness packs the current source (including its prepack build), installs that archive outside the checkout, and invokes only the installed CLI. The source checkout supplies an existing deterministic ACP fixture, copied into the temporary environment; no production module is imported by the harness.

It checks:

1. Packaged binary metadata, help and runtime lock.
2. Repository enrollment, health and disabled startup/client registration.
3. Exact fixture provider enrollment and a completed ACP v2 turn.
4. A deliberately broken implementation failing a real Node verifier.
5. Repaired code passing verification and finish with that evidence.
6. Finished session/evidence retained after daemon stop/start.
7. Authenticated stop and removal of the temporary installation and exact Windows user PATH entry.

The harness uses paths containing spaces. It does not install globally. The installer does temporarily append the test home's bin directory to Windows user PATH; cleanup removes only that entry. If authenticated shutdown cannot be established, the harness fails and retains potentially live state rather than deleting underneath it. PATH cleanup is attempted independently. Private managed-home contents are never uploaded as artifacts.

The archive install initially skips dependency lifecycle scripts and optional packages; managed setup then exercises its normal locked dependency installation. It is a test of the release candidate archive, not a claim that those changes are already published on npm.

## Coverage limits

Fixture turns cost no model quota and require no provider credentials. They prove protocol and acceptance behavior, not live inference or provider approval. Discovery of installed real CLIs is informational; absent providers on a clean runner do not fail the fixture gate.

Loopback HTTP/SSE and the OAuth regression tests do not establish a public endpoint or a successful Grok, ChatGPT, Claude or Muse connector enrollment. Human login, MFA and native approval stay with the owner.

The restart check uses a finished session. It does not promise that an active worker survives bridge restart; the session-host proposal remains unimplemented. Windows runner checks do not prove desktop sign-in or physical reboot acceptance. macOS is not part of this matrix.

## Reading failures

Open the repository's **Actions → Verify → run → failing job/step**. Keep OS, Node version and commit SHA with any bug report. Use `npm run test:package`, `npm run connection:lab` or `npm run conformance:providers` to reproduce the relevant failure. Build first for the two labs.

Do not share owner configuration, runtime credentials or account files with CI. A green fixture job does not authorize enabling a real connector or publishing a release. Results and remaining blockers belong in [verification history](VERIFICATION.md).

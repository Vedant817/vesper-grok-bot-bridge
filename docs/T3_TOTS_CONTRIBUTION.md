# T3 Tots contribution handoff

A dedicated T3 Code worker thread owns the T3 Tots fixes. The Vesper repo is not modified by that thread.

- **Thread:** [T3 Tots audit fixes — one PR per fix](t3-thread://v2/a5fdbfcb-a18f-41e7-a307-f7e7557f4761/mcp:launch:2c8c323b4bb97a04a22934b485539de10ba32647338ffab198e0d7e5e6e9f54b)
- **T3 project:** `mcp:d74329bf-11ce-497e-aa45-d6a5bf32dc60` (`t3-tots`)
- **Fork:** `Vedant817/t3-tots`
- **Upstream:** `Deepusleepy/t3-tots`
- **Base:** `origin/main` at `1d87d0e` (`v1.5.1`)
- **Created:** 2026-11-29

## Rules given to the worker

- One fix per branch and one PR per fix. Do not bundle fixes.
- Do not add the Vesper coding-CLI feature to T3 Tots.
- Do not touch or duplicate open PRs #52, #54, #55, #56 or #58.
- Do not merge, force-push or push to `main`.
- Keep each PR's tests and limits in its body.

## Queue

| Order | Branch | Fix | PR title |
|---:|---|---|---|
| 1 | `fix/t3listen-dry-run` | Make `setup`/`install`/`uninstall` reject `--dry-run` instead of writing. | `fix(t3listen): make dry-run fail closed` |
| 2 | `fix/scan-private-fixtures` | Allow the exact intentional test fixtures in the public-safety scan; no CI change in this PR. | `fix(scan): allow intentional test fixtures` |
| 3 | `fix/t3ctl-redaction` | Apply the shared redaction to every `t3ctl` text/error path. | `fix(t3ctl): redact thread text and error bodies` |
| 4 | `fix/runtime-host-validation` | Validate `server-runtime.json` host/port and refuse non-loopback token sends by default. | `fix(t3): validate runtime host before sending the token` |
| 5 | `fix/private-data-permissions` | Private writes for state, logs, prompts and copied `out/` files. | `fix(t3): keep generated thread data private` |
| 6 | `fix/manifest-dest-validation` | Validate manifest `dest`/`path` and quote the generated installer shell. | `fix(install): validate manifest destination paths` |
| 7 | `fix/default-runtime-mode` | Default new T3 threads to `approval-required`; explicit full access only. | `fix(t3ctl): default new threads to approval-required` |

The worker must verify each branch with the T3 Tots Node/Python tests, the manifest check and `scripts/check.sh` (recording any private-word-list limitation), then push and open the PR against `Deepusleepy/t3-tots`.

## Status

- **In progress:** the worker thread is running in the `t3-tots` worktree.
- No T3 Tots branch, commit or PR existed before this handoff; the fork was clean at `1d87d0e`.

## Opened PRs

| Order | Branch | PR |
|---:|---|---|
| 1 | `fix/t3listen-dry-run` | [#59](https://github.com/Deepusleepy/t3-tots/pull/59) |
| 2 | `fix/scan-private-fixtures` | [#60](https://github.com/Deepusleepy/t3-tots/pull/60) |
| 3 | `fix/t3ctl-redaction` | [#61](https://github.com/Deepusleepy/t3-tots/pull/61) |
| 4 | `fix/runtime-host-validation` | [#62](https://github.com/Deepusleepy/t3-tots/pull/62) |

PR #59 changes `tools/t3listen`, its regression test, `manifest.json` and the `t3-install-tools` pin. It records the known `check.sh` public-safety limitation, which PR #60 addresses. PR #60 is scanner/test only and does not add the CI scan, which remains a separate fix. PR #61 adds `tools/redact.js` and applies it across `t3ctl`; it is the largest of the queue because it adds the shared module, tests and install metadata. PR #62 validates `server-runtime.json` and refuses non-loopback token sends by default.

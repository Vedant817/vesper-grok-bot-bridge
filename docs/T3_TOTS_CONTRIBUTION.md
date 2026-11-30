# T3 Tots contribution handoff

A dedicated T3 Code worker thread owned the T3 Tots fixes. The Vesper repo was not modified by that thread.

- **Thread:** [T3 Tots audit fixes — one PR per fix](t3-thread://v2/a5fdbfcb-a18f-41e7-a307-f7e7557f4761/mcp:launch:2c8c323b4bb97a04a22934b485539de10ba32647338ffab198e0d7e5e6e9f54b)
- **T3 project:** `mcp:d74329bf-11ce-497e-aa45-d6a5bf32dc60` (`t3-tots`)
- **Fork:** `Vedant817/t3-tots`
- **Upstream:** `Deepusleepy/t3-tots`
- **Base:** `origin/main` at `1d87d0e` (`v1.5.1`)
- **Status:** complete. Seven branches, seven commits above `origin/main`, seven open PRs. Nothing merged, force-pushed or published.

## Rules given to the worker

- One fix per branch and one PR per fix. No bundled fixes.
- No Vesper coding-CLI feature in T3 Tots.
- No touch or duplicate of open PRs #52, #54, #55, #56 or #58.
- No merge, no force-push, no push to `main`.
- Each PR records its focused tests and limits.

## Opened PRs

| Order | Branch | Commit | PR | Focused evidence |
|---:|---|---|---|---|
| 1 | `fix/t3listen-dry-run` | `892f71b` | [#59](https://github.com/Deepusleepy/t3-tots/pull/59) | t3listen 120/120; install 62 pass, 1 skip; scan 6/6; manifest ok |
| 2 | `fix/scan-private-fixtures` | `98b996f` | [#60](https://github.com/Deepusleepy/t3-tots/pull/60) | scan clean with 26 intentional fixture hits skipped; scan_test 10/10; install 62 pass, 1 skip; manifest ok |
| 3 | `fix/t3ctl-redaction` | `c79f91a` | [#61](https://github.com/Deepusleepy/t3-tots/pull/61) | redact + t3ctl 50/50; skills + thread-match 23/23; install 62 pass, 1 skip; manifest ok |
| 4 | `fix/runtime-host-validation` | `1382101` | [#62](https://github.com/Deepusleepy/t3-tots/pull/62) | runtime + t3ctl 50/50; t3listen 119/119; install 62 pass, 1 skip; scan 6/6; manifest ok |
| 5 | `fix/private-data-permissions` | `a896f15` | [#63](https://github.com/Deepusleepy/t3-tots/pull/63) | private-file + t3ctl 49 pass, 1 POSIX-only skip; t3listen 119/119; install 62 pass, 1 skip; scan 6/6; manifest ok |
| 6 | `fix/manifest-dest-validation` | `4b97bce` | [#64](https://github.com/Deepusleepy/t3-tots/pull/64) | install 64 pass, 1 skip, including malicious-manifest and make-manifest rejection tests; scan 6/6; manifest ok |
| 7 | `fix/default-runtime-mode` | `18b1f93` | [#65](https://github.com/Deepusleepy/t3-tots/pull/65) | t3ctl 48/48; install 62 pass, 1 skip; scan 6/6; manifest ok |

All seven PRs report `MERGEABLE` against `main`. Each branch is exactly one commit above `origin/main`; none is stacked.

## What each PR changes

1. **#59** — `t3listen setup/install/uninstall --dry-run` now exits with `DRY_RUN_UNSUPPORTED` before reading stdin or changing the computer. Adds a regression test; refreshes the manifest and install pin.
2. **#60** — the public-safety scan allows only exact intentional fixture values in their named test files and reports how many it skipped. A value elsewhere, or a new value, still fails. Windows `me` and Linuxbrew placeholders are handled.
3. **#61** — adds `tools/redact.js` and applies it to every `t3ctl` text and error path: `read`, `pending`, `queue`, `diff`, `status`, `raw`, `search`, listings and watch. JSON paths preserve ids.
4. **#62** — validates `server-runtime.json` host/port and refuses non-loopback token sends before opening a socket unless the explicit remote opt-in is set.
5. **#63** — adds `tools/private-file.js` and uses it for `listen.json`, listener state/logs, watch state, prompts, copied `out/` files and the small JSON records. POSIX `0600`; Windows `icacls` inheritance removal; atomic rename.
6. **#64** — validates manifest `path`/`dest`, rejects absolute/`..`/metacharacter values with `BAD_MANIFEST`, and quotes the generated POSIX installer paths.
7. **#65** — `t3ctl new` and `tasks --upsert` default to `approval-required`; `full-access` is explicit and validated. README updated.

## Limits recorded

- `scripts/check.sh` was not completed for any item. Its public-safety step is red on `main` because of the intentional test fixtures; PR #60 fixes that. No other check failed before that step.
- The item 1 full `node --test tests/*.test.js` run was interrupted; the focused t3listen file passed 120/120. Later items used focused files under the 15-minute timebox.
- No live T3 Code instance or real credentials were used. Fake local servers covered payload, redaction and host validation.
- Item 5's POSIX `0600` assertion is skipped on this Windows host; the Windows ACL path is mocked with `icacls`.
- Item 7 is a deliberate product-default change. If the maintainer considers full access intentional for automation, the enum validation and explicit warning can remain while the default is discussed.
- `VERSION` was left unchanged and nothing was published.

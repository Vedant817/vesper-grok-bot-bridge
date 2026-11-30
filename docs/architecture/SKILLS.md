# Skill inventory for the architecture pass

Installed with `skills` CLI 1.9.1 using `--copy -a opencode`. Exact source commits and hashes are recorded in [skills-lock.json](../../skills-lock.json).

## Third-party project skills

| Pack | Source commit | Installed skills |
| --- | --- | --- |
| `mattpocock/skills` | `255351f0a1d3a3a1b6fcf87200c1110f5e8c5777` | `improve-codebase-architecture`, `codebase-design`, `setup-matt-pocock-skills`, `domain-modeling`, `tdd`, `diagnosing-bugs` |
| `wshobson/agents` | `c96b5f6552dba32e4492307493ee613581430715` | `architecture-patterns`, `architecture-decision-records`, `monorepo-management` |
| `obra/superpowers` | `22f0b463e7a5e579904dd6211a520321035526f7` | `brainstorming`, `writing-plans`, `executing-plans`, `test-driven-development`, `systematic-debugging`, `requesting-code-review`, `receiving-code-review`, `verification-before-completion`, `using-git-worktrees`, `subagent-driven-development`, `finishing-a-development-branch`, `writing-skills` |

The installed files are copied under `.agents/skills/` rather than symlinked, so they are reviewable in the repository. They run with the agent's permissions; do not run their scripts blindly.

## How they were used

- `mp-improve-codebase-architecture` and `codebase-design` supplied the deep-module, seam, leverage and locality vocabulary for the audit and the `BridgeService` split decision.
- `architecture-patterns` and `architecture-decision-records` informed the dependency-direction rules, composition-root decision and ADR format.
- `superpowers`, `tdd` and `test-driven-development` enforced characterization-first changes, focused verification and evidence before completion.
- `monorepo-management` was evaluated for the package-layout decision. The evidence did not justify a workspace split at 62 files and one distribution; ADR-0001 records the rationale.

## Repository-local skills

`.agents/skills/` also contains ten skills owned by this repository:

- `architecture-governance`
- `portable-module-design`
- `upstream-integration`
- `provider-development`
- `connector-development`
- `module-extraction`
- `architecture-regression-review`
- `contract-first-development`
- `feature-integration`
- `cross-platform-engineering`

These encode this repository's actual boundaries, commands and prohibited practices. They are not copies of third-party skill text.

## Notes

- The third-party skill files remain under their original skill names and are tracked by `skills-lock.json`.
- MIT licenses were verified at the three pinned source revisions. Preserve [the upstream notices](../../.agents/skills/THIRD_PARTY_NOTICES.md) when redistributing copied skills; `UPSTREAM.yaml` records the sources and `skills-lock.json` records per-skill revisions.
- Do not import unrelated skills from these large packs merely because they are available.

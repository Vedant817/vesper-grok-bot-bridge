# T3 Tots analysis

Two deliverables, each with a full Markdown analysis and a standalone visual companion.

| # | Question | Markdown | Visualization |
|---|---|---|---|
| 1 | What does T3 Tots do better than Vesper, and what should we port? | [01-what-t3-tots-does-better.md](01-what-t3-tots-does-better.md) | [01-what-t3-tots-does-better.html](01-what-t3-tots-does-better.html) |
| 2 | What is wrong, risky, vulnerable, or worth contributing? | [02-audit-and-contribution-plan.md](02-audit-and-contribution-plan.md) | [02-audit-and-contribution-plan.html](02-audit-and-contribution-plan.html) |

The compact [thread-summary.html](thread-summary.html) is the theme-native version rendered in the chat. It uses the host's CSS variables rather than the standalone page palette.

## The short version

- **T3 Tots is better at product-facing reliability.** It budgets the model's context (a 2,180-character event routine; 48,000 before v1.4.33), names uncertain writes (`WRITE_STATE: none / unknown / sent`), requires an exact request id plus `--user-approved` for approvals, pushes events through a mature listener, and installs autostart on macOS, Linux, and Windows.
- **Vesper is better at proof.** Detached worktrees, an owner-configured verifier, official MCP/ACP/Codex contracts, HTTPS/OAuth/host/origin checks, centralized redaction, and durable mutation receipts.
- **The useful move is a port, not a rewrite.** Add T3 Tots's product discipline around Vesper's proof layer: prompt budgets, status words, consent provenance, an optional notify adapter, cross-platform startup, prompt tests, a privacy scan, and a per-file community manifest.
- **The audit's top risks are local, not npm CVEs.** `t3ctl` prints thread text without the redaction used by `t3q.py` / `t3listen`; a runtime file can send the bearer token over plain HTTP to a LAN host; state files with thread content are not private; `--dry-run` can still write; a new bot thread defaults to full access; and the documented public-safety gate is red on `main`.
- **Do not duplicate the open work.** PR #56 fixes a half-open websocket that can silence the listener for hours; PR #54 adds a thread filter; PR #55 adds an OpenBot host table; PR #58 rewrites the README; issue #57 explains why an MCP Events migration is not ready.

## Scope and evidence

- T3 Tots `v1.5.1` at `1d87d0e`; Vesper `0.1.2` at `a2770be`.
- The fork `Vedant817/t3-tots` was byte-identical to upstream at analysis time.
- Repository gates: 206 Node tests passed; 62 Python install tests passed (1 skipped); 6 scan tests passed; the manifest check passed. `t3q_test.py` hit an environment-specific `ENOSPC` on a 5 GB sparse file.
- Four behaviours were reproduced with disposable local fake T3 servers: raw secret output, token-to-LAN-host, `full-access` default, and `--dry-run` writing `listen.json`.
- No live T3 Code instance, Grok Bot account, or real credential was used. POSIX file modes and launchd/systemd are code inspection, not execution.

The Markdown files contain the full evidence, file:line references, threat model, and contribution plan. The HTML files are self-contained visual summaries; they link back to the Markdown.

The one-fix-per-PR handoff is tracked in [../T3_TOTS_CONTRIBUTION.md](../T3_TOTS_CONTRIBUTION.md).

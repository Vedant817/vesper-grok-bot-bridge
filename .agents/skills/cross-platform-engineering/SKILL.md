---
name: cross-platform-engineering
description: Use when changing Windows, Linux or macOS behavior, paths, process launch, credentials, autostart or filesystem permissions.
---

# Cross-platform engineering

## When to use

- Adding OS-specific code or changing path/process/credential behavior.
- Claiming support for a platform not covered by tests.
- Touching DPAPI, ACLs, PowerShell, scheduled tasks, PTY, named pipes or Unix sockets.

## Do not use

- To hide platform differences behind a generic wrapper without tests.
- To claim universal support from a Windows-only run.

## Workflow

1. Identify the platform-specific behavior and its fallback.
2. Put OS mechanics behind a narrow internal interface; keep orchestration platform-neutral.
3. Preserve safe process launch (`shell:false`, absolute executables, no cwd resolution).
4. Add tests for the platform you can run; mark the others as code-inspected or CI-only.
5. Update `docs/VERIFICATION.md` with exact OS, commands and limitations.
6. Never weaken permission or credential handling to make a platform test pass.

## Rules

- Worktree isolation is not an OS sandbox.
- Do not copy credentials between platforms.
- Do not assume VBScript, PowerShell or `cmd` exists.
- A POSIX mode/ACL claim needs a POSIX test or a fix.

## Required checks

- `npm run lint`, `npm run arch:check`, focused platform tests.
- CI matrix result when available.
- Explicit limitation statement for untested platforms.

## Completion criteria

The platform boundary is explicit, tests cover the executed path, and unsupported platforms are reported rather than assumed.

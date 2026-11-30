# ADR-0008: Explicit JScript startup container on Windows

- Status: accepted
- Date: 2026-11-30
- Owner: managed-runtime

## Problem

Windows can retain Windows Script Host while omitting the optional VBScript engine. The previous hidden `.vbs` trampoline failed before launching Node on that host. A missing `.js` file association also makes an implicit JScript script unreliable.

## Decision

Use a UTF-16LE Windows Script File (`.wsf`) with an explicit `language="JScript"` declaration. The script launches the same owner-installed Node/launcher command with window style zero, waits, and propagates its exit code. Task identity, current-user scope, limited privileges, restart policy and CLI commands remain unchanged. No OS optional feature or native account is installed by this change.

Use a hash of the exact managed home for the WSF ownership marker, so XML-significant home text cannot corrupt the file. Preserve the legacy VBScript generator/encoder exports for compatibility. Installation migrates only matching owned legacy startup artifacts; status/removal recognize both generations, and foreign files are preserved. A failed scheduler inspection still prevents claiming complete removal.

## Alternatives

- Require owners to enable VBScript: adds an optional OS dependency and can need administrator action.
- Use an implicit `.js` script: file association is not guaranteed.
- Compile a native hidden helper: adds a compiler/artifact lifecycle and a larger migration for the same launch contract.

## Evidence and limits

Regression tests execute the real WSF wrapper and assert the native child exit code, including Unicode, spaces and quoted paths. Mocked scheduler tests cover owned legacy migration and foreign-file preservation without registering startup on the owner's machine. A script-host pass is not physical reboot/sign-in acceptance; Windows Script Host and its JScript engine must still be allowed by owner policy.

Published npm `0.1.2` retains the old startup implementation. This decision applies to the reviewed source candidate; merging does not publish an updated npm package or migrate an existing installation automatically.

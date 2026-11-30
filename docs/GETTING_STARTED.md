# Community setup — no source checkout

Install Vesper once and connect your own accounts. You do not need its source code, a build command or the Bot publisher kit. If you already use T3 Code, follow [T3 setup](T3_CONNECT_QUICKSTART.md) instead; no bridge install is needed.

## 1. Prepare your computer

Install [Node.js 22 or newer, including npm](https://nodejs.org/en/download), [Git](https://git-scm.com/downloads), and a supported coding CLI. Start with one you already use: Codex and Claude Code have native adapters; ACP tools need [provider enrollment](CLI_CONNECTIONS.md). Sign in through that CLI's own login. Provider access and usage charges are separate from Vesper.

Your own project must already be a Git repository with at least one commit and a real automated check. Workers start from committed `HEAD`; your uncommitted changes are not their starting point.

On Windows, open **Start → PowerShell**. On macOS/Linux, open **Terminal**. Enter each line and press Enter:

```sh
node --version
npm --version
git --version
```

Expect Node `v22` or newer and a version from each other command. If a command is missing, finish its installation and reopen the terminal first.

The setup currently uses terminal commands; there is no graphical wizard. Windows is the most exercised platform and the only one with sign-in autostart. Non-Windows startup and live acceptance are not equally tested. The known Windows VBScript startup-test limit is recorded in [verification history](VERIFICATION.md).

## 2. Install the published package

```sh
npm install -g grok-bot-mcp-agent@0.1.2
grok-agent-bridge --help
```

The first command downloads Vesper; `-g` makes its command available outside one project. The second should show bridge commands. Use a normal user terminal. If npm reports permissions problems, fix your user npm installation rather than running arbitrary scripts as administrator.

> **Version note:** Published `grok-bot-mcp-agent@0.1.2` provides the core `agent_discover`, `agent_dispatch`, `agent_monitor`, `agent_wait`, `agent_read`, `agent_respond`, `agent_followup`, `agent_verify`, `agent_finish`, `agent_cancel`, `agent_resume` and `agent_attach` tools. Newer source-candidate tools and flags described elsewhere in this repository (`agent_capabilities`, `agent_timeline`, `agent_t3_projects`, `agent_t3_spawn`, `--acp-version`) require a newer release or building from source; use [the release distribution guide](DISTRIBUTION.md) if you need a pre-release archive.

For a trusted publisher's runtime archive, use [archive installation](DISTRIBUTION.md#install-the-standalone-runtime). GitHub's **Code → Download ZIP** contains developer source, not the runtime installer. Even a runtime archive can need network access for dependencies during setup.

## 3. Choose your project

Replace this path with your own existing Git project. Keep the quotes for paths with spaces:

```sh
grok-agent-bridge setup --repository "C:/Code/my-project"
```

macOS/Linux example (run only the example for your computer):

```sh
grok-agent-bridge setup --repository "/Users/you/Code/my-project"
```

Setup installs locked runtime dependencies into a per-user managed home, protects local credentials, enrolls the project, registers supported MCP clients and enables Windows sign-in startup when enrollment succeeds. It does not log into providers or create a public tunnel.

To configure startup and MCP entries yourself, add `--no-autostart --no-clients` to the setup command.

Check for `enrollment.enrolled: true` and `enrollmentRequired: false`. If enrollment failed, use [the fix below](#project-enrollment-failed) before continuing.

## 4. Check local health

```sh
grok-agent-bridge doctor
grok-agent-bridge call agent_discover
```

Expect `healthy: true`, at least one enrolled root and a running daemon. Discovery should include your chosen provider with `available: true`. Detection does not prove login, balance or inference readiness. Resolve provider errors through its native CLI login/help. Vesper does not switch accounts or models automatically.

For ACP workers, complete [provider enrollment](CLI_CONNECTIONS.md) now. Use your own executable path and exact model ID.

## 5. Connect your assistant

### Local assistant

Restart Codex, Claude Code or OpenCode after setup so it reads its saved MCP entry. Setup preserves conflicting entries and reports them rather than overwriting them. If you used `--no-clients`, or use another host, follow [manual stdio setup](CONNECTING_BOTS.md#local-stdio-clients). This path needs no public URL.

### Cloud bot

For Grok, add [Vesper — CLI](https://x.ai/bot/BuUvKwDGbSoqwNvNDreQk). The template supplies instructions; it does not install or connect your computer.

Follow [remote HTTPS enrollment](STANDALONE.md#remote-https-enrollment): configure a tunnel or reverse proxy, enable the bridge listener for that exact HTTPS origin, enter its public `/mcp` URL in the assistant and approve its exact pending OAuth request locally. Someone familiar with tunnels may need to help with this step. [Per-host instructions](CONNECTING_BOTS.md) cover other assistants and their connector requirements.

Keep provider login, bridge OAuth and T3 OAuth separate. Never paste credentials into chat. The coding computer must stay awake and online with the bridge and tunnel running. Read [network safety](NETWORK_SECURITY.md) before remote enrollment.

## Try your first task

First ask the connected assistant:

> Discover my enrolled repositories and bridge providers. Report what is available without starting work or editing files.

Select the exact repository, provider and model from its result. Then ask:

> Use the repository, provider and model I selected for one small change: correct a typo I identify. Keep the same session for corrections, show me the diff, run the enrolled verifier and only finish with current passing evidence. Do not push, merge or deploy.

Review the diff and actual test evidence. A finished agent reply is not a passing check. `agent_finish` records acceptance; it does not commit or merge changes into your project. See [session review and recovery](SUPERVISION.md) before transferring accepted changes. Worktrees isolate tracked edits, not OS authority. Native permissions and the assistant's approval prompts still apply.

## Common setup problems

### Command not found or PowerShell blocks npm.ps1

Reopen the terminal after installation. If PowerShell specifically blocks `npm.ps1`, use `npm.cmd` for npm commands and `grok-agent-bridge.cmd` for bridge commands. No execution-policy change is required. If commands remain missing, check `npm config get prefix` and your user PATH. Restart MCP clients after setup too.

### Project enrollment failed

`No verification script found` means the runtime was installed but this project could not be enrolled. Setup detects suitable npm `check` or `test` scripts. Otherwise ask your project's maintainer for its real test executable and arguments. For a Windows Python project that actually uses pytest, for example:

```sh
grok-agent-bridge enroll "C:/Code/my-project" --verify-executable "C:/Code/my-project/.venv/Scripts/python.exe" --verify-args '["-m","pytest"]'
grok-agent-bridge start
grok-agent-bridge doctor
```

Replace these with your actual paths and checks. Never substitute an always-success command. If Git says the folder is not a repository or has no commits, resolve that in your project first. Enrollment does not create Git history or prepare project dependencies in worker worktrees.

### Doctor reports unhealthy

Run `grok-agent-bridge start`, then `doctor` again. Inspect `enrolledRoots`, `credential`, `installation` and `startupError`. Follow [managed recovery](BRIDGE.md) if startup fails. Do not delete credentials or locks to suppress errors. When asking for help, remove personal paths and endpoints from the error; never share managed-home files or account stores.

### Local discovery works but the cloud bot cannot connect

`localhost` is private to your computer. Check the tunnel, exact public HTTPS origin, `/mcp` URL and pending OAuth request. `remote status` does not check public reachability. Use [remote diagnostics](STANDALONE.md) and approve only the connection you initiated. A transport error does not prove work was never submitted; inspect existing sessions before retrying a task.

## Update or remove the bridge

Finish or cancel active tasks before updating. Install the intended published version, then rerun `setup` to activate the managed runtime. For the version documented here:

```sh
grok-agent-bridge stop
npm install -g grok-bot-mcp-agent@0.1.2
grok-agent-bridge setup --repository "C:/Code/my-project"
grok-agent-bridge doctor
```

Choose an actual published version from [npm](https://www.npmjs.com/package/grok-bot-mcp-agent) when upgrading. Updating npm alone does not replace the staged managed runtime. Existing owner configuration is retained; inspect the setup result and rediscover providers. Use the same `--home` on every command if you chose a custom home.

Add a project with `grok-agent-bridge enroll "C:/Code/another-project"`. Disable sign-in startup with `grok-agent-bridge autostart disable`.

To stop using Vesper, disconnect it in each assistant and remove its MCP client entry, then run:

```sh
grok-agent-bridge stop
grok-agent-bridge remote disable
grok-agent-bridge autostart disable
npm uninstall -g grok-bot-mcp-agent
```

Stop any separately managed tunnel too. Uninstalling the npm package does not delete the managed installation, private state or worktrees. Keep retained changes until you have reviewed them; see [managed-home locations](BRIDGE.md#managed-installation-recommended). There is no automatic full-data uninstall command.

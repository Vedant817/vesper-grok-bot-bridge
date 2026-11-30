import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { ManagedPaths } from './paths.js';
import { powershellEnvironment, powershellPath, powershellScript } from './powershell.js';
export { startManaged } from './runtime.js';

const run = promisify(execFile);
const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;
const ownership = (paths: ManagedPaths) => `' GrokAgentBridge: ${paths.home}`;
// A hash keeps arbitrary home text out of XML comments (notably `--` and `&`).
const wsfOwnership = (paths: ManagedPaths) => `<!-- GrokAgentBridge: ${createHash('sha256').update(paths.home).digest('hex')} -->`;
export const startupTaskName = (paths: ManagedPaths): string => `GrokAgentBridge-${createHash('sha256').update(paths.home.toLowerCase()).digest('hex').slice(0, 16)}`;
const daemonScript = (paths: ManagedPaths) => join(paths.home, 'daemon.wsf');

/** A hidden trampoline keeps logon silent while the scheduled task can still restart a crashed daemon. */
export function daemonVbs(paths: ManagedPaths, node = process.execPath): string {
  const command = `"${node}" "${paths.launcher}" daemon`.replace(/"/g, '""');
  return `${ownership(paths)}\r\nDim exitCode\r\nexitCode = CreateObject("WScript.Shell").Run("${command}", 0, True)\r\nWScript.Quit exitCode\r\n`;
}

/** WSF selects the installed JScript engine explicitly; it does not require VBScript or a .js association. */
export function daemonWsf(paths: ManagedPaths, node = process.execPath): string {
  const command = JSON.stringify(`"${node}" "${paths.launcher}" daemon`);
  const script = `var exitCode = new ActiveXObject("WScript.Shell").Run(${command}, 0, true);\r\nWScript.Quit(exitCode);`;
  return `<?xml version="1.0" encoding="utf-16"?>\r\n${wsfOwnership(paths)}\r\n<job id="GrokAgentBridge"><script language="JScript"><![CDATA[\r\n${script.replace(/\]\]>/g, ']]]]><![CDATA[>')}\r\n]]></script></job>\r\n`;
}

/** Windows Script Host reads ANSI unless the file starts with a UTF-16LE BOM. */
export function encodeVbs(source: string): Buffer {
  return Buffer.from('\uFEFF' + source, 'utf16le');
}

async function readVbs(file: string): Promise<string | undefined> {
  try {
    const buffer = await readFile(file);
    return buffer[0] === 0xff && buffer[1] === 0xfe ? buffer.subarray(2).toString('utf16le') : buffer.toString('utf8');
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}

export function startupScript(paths: ManagedPaths): string {
  const wscript = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wscript.exe');
  const actionArgs = `//B //NoLogo "${daemonScript(paths)}"`;
  return `$ErrorActionPreference='Stop'; $user=[System.Security.Principal.WindowsIdentity]::GetCurrent().Name; ` +
    `$action=New-ScheduledTaskAction -Execute ${literal(wscript)} -Argument ${literal(actionArgs)}; ` +
    `$trigger=New-ScheduledTaskTrigger -AtLogOn -User $user; ` +
    `$principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited; ` +
    `$settings=New-ScheduledTaskSettingsSet -Hidden -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew; ` +
    `$existing=Get-ScheduledTask -TaskName ${literal(startupTaskName(paths))} -ErrorAction SilentlyContinue; ` +
    `if($existing -and $existing.Description -ne ${literal(`Managed by GrokAgentBridge: ${paths.home}`)}){throw 'Existing startup task belongs to another installation'}; ` +
    `Register-ScheduledTask -TaskName ${literal(startupTaskName(paths))} -Description ${literal(`Managed by GrokAgentBridge: ${paths.home}`)} -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null`;
}

function startupFile(): string {
  if (!process.env.APPDATA) throw new Error('APPDATA is unavailable; cannot locate current-user Startup folder');
  return join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'GrokAgentBridge.wsf');
}

function ownedScript(source: string | undefined, paths: ManagedPaths, legacy = false): boolean {
  return legacy ? Boolean(source?.startsWith(ownership(paths) + '\r\n'))
    : Boolean(source?.startsWith(`<?xml version="1.0" encoding="utf-16"?>\r\n${wsfOwnership(paths)}\r\n`));
}

async function removeOwned(file: string, paths: ManagedPaths, legacy = false): Promise<boolean> {
  if (!ownedScript(await readVbs(file), paths, legacy)) return false;
  await unlink(file);
  return true;
}

async function removeFallbacks(paths: ManagedPaths): Promise<boolean> {
  const file = startupFile();
  const current = await removeOwned(file, paths);
  const legacy = await removeOwned(file.replace(/\.wsf$/, '.vbs'), paths, true);
  return current || legacy;
}

export async function installAutostart(paths: ManagedPaths): Promise<{ mode: string; warning?: string }> {
  if (process.platform !== 'win32') return { mode: 'unsupported', warning: 'Automatic logon startup currently supports Windows only' };
  const source = encodeVbs(daemonWsf(paths));
  const existingDaemon = await readVbs(daemonScript(paths));
  if (existingDaemon && !ownedScript(existingDaemon, paths)) throw new Error('Daemon startup file belongs to another installation');
  await writeFile(daemonScript(paths), source, { mode: 0o600 });
  let scheduled = false;
  try {
    await run(powershellPath(), ['-NoProfile', '-NonInteractive', '-Command', powershellScript(startupScript(paths), ['Microsoft.PowerShell.Utility', 'ScheduledTasks'])], { env: powershellEnvironment(), windowsHide: true, timeout: 20000 });
    scheduled = true;
  } catch { /* The owner-scoped Startup folder remains the explicit scheduler fallback. */ }
  if (scheduled) {
    await removeFallbacks(paths);
    await removeOwned(join(paths.home, 'daemon.vbs'), paths, true);
    return { mode: 'scheduled-task' };
  } else {
    const file = startupFile();
    const existing = await readVbs(file);
    const legacyFile = file.replace(/\.wsf$/, '.vbs');
    const legacy = await readVbs(legacyFile);
    if ((existing && !ownedScript(existing, paths)) || (legacy && !ownedScript(legacy, paths, true))) throw new Error('Startup file belongs to another installation');
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, source, { mode: 0o600 });
    await removeOwned(legacyFile, paths, true);
    await removeOwned(join(paths.home, 'daemon.vbs'), paths, true);
    return { mode: 'startup-folder', warning: 'Task Scheduler was unavailable. Startup-folder fallback starts hidden at logon but cannot restart a crashed process automatically.' };
  }
}

/** Reports what actually exists, rather than assuming the launcher implies autostart. */
export async function autostartStatus(paths: ManagedPaths): Promise<'scheduled-task' | 'startup-folder' | 'disabled' | 'unsupported' | 'unknown'> {
  if (process.platform !== 'win32') return 'unsupported';
  try {
    const file = startupFile();
    if (ownedScript(await readVbs(file), paths) || ownedScript(await readVbs(file.replace(/\.wsf$/, '.vbs')), paths, true)) return 'startup-folder';
  } catch { /* A missing APPDATA or unreadable Startup folder is reported below. */ }
  try {
    const description = literal(`Managed by GrokAgentBridge: ${paths.home}`);
    // Enumerate with -ErrorAction Stop: a query failure must be distinguishable from a
    // missing task. Ending with a successful statement keeps Windows PowerShell's
    // $?-derived exit code at zero when the task is simply absent.
    const { stdout } = await run(powershellPath(), ['-NoProfile', '-NonInteractive', '-Command', powershellScript(`$ErrorActionPreference='Stop'; $task=@(Get-ScheduledTask -TaskPath '\\' -ErrorAction Stop | Where-Object { $_.TaskName -eq ${literal(startupTaskName(paths))} -and $_.Description -eq ${description} }); if($task.Count -gt 0){Write-Output 'present'}; Write-Output 'checked'`, ['Microsoft.PowerShell.Utility', 'ScheduledTasks'])], { env: powershellEnvironment(), windowsHide: true, timeout: 20000 });
    return stdout.includes('present') ? 'scheduled-task' : 'disabled';
  } catch { return 'unknown'; }
}

export async function removeAutostart(paths: ManagedPaths): Promise<{ removed: boolean }> {
  if (process.platform !== 'win32') return { removed: false };
  const description = literal(`Managed by GrokAgentBridge: ${paths.home}`);
  let schedulerError: unknown, removed = false;
  try {
    const { stdout } = await run(powershellPath(), ['-NoProfile', '-NonInteractive', '-Command', powershellScript(`$ErrorActionPreference='Stop'; $task=@(Get-ScheduledTask -TaskPath '\\' -ErrorAction Stop | Where-Object { $_.TaskName -eq ${literal(startupTaskName(paths))} -and $_.Description -eq ${description} }); if($task.Count -gt 0){Unregister-ScheduledTask -TaskName ${literal(startupTaskName(paths))} -Confirm:$false; Write-Output 'removed'}; Write-Output 'checked'`, ['Microsoft.PowerShell.Utility', 'ScheduledTasks'])], { env: powershellEnvironment(), windowsHide: true, timeout: 20000 });
    if (stdout.includes('removed')) removed = true;
  } catch (error) { schedulerError = error; }
  if (await removeFallbacks(paths)) removed = true;
  // A successful Startup-file removal must not hide a failed task query: the scheduled
  // task may still exist, and the caller needs to know that disabling was incomplete.
  if (schedulerError) throw new Error(removed
    ? 'Could not inspect/remove the managed scheduled task; the Startup-folder entry was removed'
    : 'Could not inspect/remove the managed scheduled task');
  await removeOwned(daemonScript(paths), paths);
  await removeOwned(join(paths.home, 'daemon.vbs'), paths, true);
  return { removed };
}

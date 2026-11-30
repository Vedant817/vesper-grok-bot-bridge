import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const scheduler = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const { promisify } = await import('node:util');
  const execFile = Object.assign(() => {}, { [promisify.custom]: scheduler.run });
  return { ...actual, execFile };
});
import { managedPaths } from '../src/managed/paths.js';
import { installAutostart, removeAutostart, autostartStatus, daemonVbs, encodeVbs } from '../src/managed/startup.js';

const roots: string[] = [];
beforeEach(() => { scheduler.run.mockReset(); scheduler.run.mockResolvedValue({ stdout: 'checked', stderr: '' }); });
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'bridge-startup-test-')); roots.push(root);
  const home = join(root, "José -- tools & owner's bridge"); await mkdir(home);
  vi.stubEnv('APPDATA', join(root, 'appdata'));
  const folder = join(root, 'appdata', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  await mkdir(folder, { recursive: true });
  return { paths: managedPaths(home), folder };
}

it.runIf(process.platform === 'win32')('migrates owned legacy fallback to WSF without a real scheduler registration', async () => {
  const { paths, folder } = await fixture();
  const legacy = encodeVbs(daemonVbs(paths));
  await writeFile(join(folder, 'GrokAgentBridge.vbs'), legacy);
  await writeFile(join(paths.home, 'daemon.vbs'), legacy);
  scheduler.run.mockRejectedValue(new Error('scheduler unavailable'));
  expect(await installAutostart(paths)).toMatchObject({ mode: 'startup-folder' });
  const installed = await readFile(join(folder, 'GrokAgentBridge.wsf'));
  expect(installed.subarray(2).toString('utf16le')).toContain('language="JScript"');
  await expect(access(join(folder, 'GrokAgentBridge.vbs'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(access(join(paths.home, 'daemon.vbs'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await autostartStatus(paths)).toBe('startup-folder');
});

it.runIf(process.platform === 'win32')('removes owned fallback entries after scheduled-task migration', async () => {
  const { paths, folder } = await fixture();
  scheduler.run.mockRejectedValueOnce(new Error('scheduler unavailable'));
  await installAutostart(paths);
  await writeFile(join(folder, 'GrokAgentBridge.vbs'), encodeVbs(daemonVbs(paths)));
  expect(await installAutostart(paths)).toEqual({ mode: 'scheduled-task' });
  for (const name of ['GrokAgentBridge.vbs', 'GrokAgentBridge.wsf']) await expect(access(join(folder, name))).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await readFile(join(paths.home, 'daemon.wsf'))).length).toBeGreaterThan(0);
});

it.runIf(process.platform === 'win32')('preserves foreign fallback and daemon files when installing or disabling', async () => {
  const { paths, folder } = await fixture();
  const foreign = 'unrelated startup content';
  await writeFile(join(folder, 'GrokAgentBridge.vbs'), foreign);
  await writeFile(join(paths.home, 'daemon.vbs'), foreign);
  scheduler.run.mockRejectedValueOnce(new Error('scheduler unavailable'));
  await expect(installAutostart(paths)).rejects.toThrow('another installation');
  await removeAutostart(paths);
  expect(await readFile(join(folder, 'GrokAgentBridge.vbs'), 'utf8')).toBe(foreign);
  expect(await readFile(join(paths.home, 'daemon.vbs'), 'utf8')).toBe(foreign);
});

it.runIf(process.platform === 'win32')('disables both owned legacy and current fallback without hiding scheduler failures', async () => {
  const { paths, folder } = await fixture();
  scheduler.run.mockRejectedValueOnce(new Error('scheduler unavailable'));
  await installAutostart(paths);
  await writeFile(join(folder, 'GrokAgentBridge.vbs'), encodeVbs(daemonVbs(paths)));
  scheduler.run.mockRejectedValueOnce(new Error('cannot query scheduler'));
  await expect(removeAutostart(paths)).rejects.toThrow('Startup-folder entry was removed');
  for (const name of ['GrokAgentBridge.vbs', 'GrokAgentBridge.wsf']) await expect(access(join(folder, name))).rejects.toMatchObject({ code: 'ENOENT' });
  // An uninspected scheduled task may still reference this file.
  await expect(access(join(paths.home, 'daemon.wsf'))).resolves.toBeUndefined();
});

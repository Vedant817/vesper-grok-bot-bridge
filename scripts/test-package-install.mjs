#!/usr/bin/env node
// End-user acceptance through the packed CLI only: no imports from src or dist.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npmCli = process.env.npm_execpath;
assert(npmCli, 'Run with npm run test:package');
const base = await mkdtemp(join(tmpdir(), 'vesper-package-test-'));
const home = join(base, 'managed home');
const project = join(base, 'sample project');
const prefix = join(base, 'installed package');
const env = { ...process.env, GROK_AGENT_BRIDGE_HOME: home };
const checks = {};
let entry;

function run(executable, args, cwd = base, timeout = 120000) {
  const result = spawnSync(executable, args, { cwd, env, encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    // Do not dump setup records, environment or credential files into CI artifacts.
    throw new Error(`Command ${args[0]} failed (exit=${result.status}, ${result.error?.code ?? 'process'}): ${(result.stderr || '').slice(-2000)}`);
  }
  return result.stdout;
}
const npm = (args, cwd = base) => run(process.execPath, [npmCli, ...args], cwd, 300000);
const cli = (...args) => run(process.execPath, [entry, ...args, '--home', home], base, 300000);
const json = (...args) => JSON.parse(cli(...args));
const call = (tool, args = {}) => json('call', tool, JSON.stringify(args));
const goodSum = 'module.exports = (a, b) => a + b;\n';

// setup also adds its bin to the Windows user PATH, even with --no-clients.
// Cleanup removes only this freshly allocated home, preserving concurrent edits.
function removeTemporaryPath() {
  if (process.platform !== 'win32') return;
  const script = `$ErrorActionPreference='Stop'; $bin=$env:VESPER_TEST_BIN; $p=[Environment]::GetEnvironmentVariable('Path','User'); $parts=@($p -split ';'); $keep=@($parts | Where-Object {$_.TrimEnd('\\') -ine $bin.TrimEnd('\\')}); if($keep.Count -ne $parts.Count){[Environment]::SetEnvironmentVariable('Path',($keep -join ';'),'User')}`;
  const result = spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...env, VESPER_TEST_BIN: join(home, 'bin') }, windowsHide: true, encoding: 'utf8', timeout: 30000,
  });
  assert(!result.error && result.status === 0, 'Temporary user PATH cleanup failed');
}

try {
  console.log('Packing the current checkout and installing into a disposable npm prefix...');
  const [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', base], root));
  const archive = join(base, packed.filename);
  npm(['install', '--prefix', prefix, '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund', archive]);
  const installed = join(prefix, 'node_modules', 'grok-bot-mcp-agent');
  entry = join(installed, 'dist', 'index.js');
  const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'));
  assert.equal(manifest.bin['grok-agent-bridge'], 'dist/index.js');
  assert(JSON.parse(await readFile(join(installed, 'runtime-lock.json'), 'utf8')).lockfileVersion);
  assert(run(process.execPath, [entry, '--help']).includes('Managed installation:'));
  checks.packedCli = true;

  await mkdir(project);
  await writeFile(join(project, 'package.json'), JSON.stringify({ private: true, scripts: { check: 'node --test check.cjs' } }));
  await writeFile(join(project, 'sum.cjs'), goodSum);
  await writeFile(join(project, 'check.cjs'), `const test = require('node:test'); const assert = require('node:assert/strict'); const sum = require('./sum.cjs'); test('adds signed numbers', () => { assert.equal(sum(2, 3), 5); assert.equal(sum(-2, 2), 0); });\n`);
  // Existing deterministic ACP fixture, copied outside the checkout before enrollment.
  const fixture = join(base, 'fixture.mjs');
  await copyFile(join(root, 'tests', 'fixtures', 'acp-v2-agent.mjs'), fixture);
  for (const args of [['init'], ['add', '.'], ['-c', 'user.name=Package Test', '-c', 'user.email=package@example.invalid', 'commit', '-m', 'sample']]) run('git', args, project);

  console.log('Testing managed setup and health with client registration and autostart disabled...');
  const setup = json('setup', '--repository', project, '--no-clients', '--no-autostart');
  assert.equal(setup.enrollment.enrolled, true);
  assert.equal(setup.enrollmentRequired, false);
  assert.equal(setup.clients.status, 'skipped');
  assert.equal(setup.startup.mode, 'disabled');
  assert.equal(json('doctor').healthy, true);
  checks.setup = true;

  cli('stop');
  assert.equal(json('provider', 'add', '--id', 'package-fixture', '--command', process.execPath, '--args', JSON.stringify([fixture]), '--models', '["fixture-v2"]', '--acp-version', '2').enrolled, true);
  cli('start');
  const providers = call('agent_discover');
  assert(providers.some(provider => provider.id === 'package-fixture' && provider.available));
  checks.discovery = true;
  const session = call('agent_start', { provider: 'package-fixture', model: 'fixture-v2', directory: project, task: 'Inspect the sample project', requestId: 'package-acceptance-session' });
  let view;
  const deadline = Date.now() + 30000;
  do {
    view = call('agent_read', { sessionId: session.id, detail: 'full' });
    if (view.status === 'awaiting_review') break;
    assert(!['failed', 'cancelled', 'interrupted'].includes(view.status), `Unexpected fixture status: ${view.status}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  assert.equal(view.status, 'awaiting_review');
  assert(view.events.some(item => item.event.type === 'output'));
  assert.equal(view.nativeId, 'v2-session');
  checks.fixtureTurn = true;

  console.log('Testing failing verification, repair, acceptance and retained evidence after restart...');
  await writeFile(join(view.cwd, 'sum.cjs'), 'module.exports = () => 0;\n');
  assert.equal(call('agent_verify', { sessionId: session.id }).passed, false);
  checks.failedVerifier = true;
  await writeFile(join(view.cwd, 'sum.cjs'), goodSum);
  const evidence = call('agent_verify', { sessionId: session.id });
  assert.equal(evidence.passed, true);
  assert.equal(call('agent_finish', { sessionId: session.id, evidenceId: evidence.id }).status, 'finished');
  checks.finish = true;
  cli('stop');
  cli('start');
  const retained = call('agent_read', { sessionId: session.id, detail: 'full' });
  assert.equal(retained.status, 'finished');
  assert.equal(retained.evidence.id, evidence.id);
  assert.equal(retained.nativeId, 'v2-session');
  checks.restartEvidence = true;
} finally {
  // Never delete files underneath a daemon whose authenticated stop failed.
  try {
    if (entry) {
      try { cli('stop'); }
      catch (error) {
        // A setup failure before publication has no daemon to stop.
        const records = await Promise.all(['runtime.json', 'daemon-owner.json'].map(file => readFile(join(home, file), 'utf8').catch(cause => {
          if (cause.code === 'ENOENT') return undefined;
          throw cause;
        })));
        if (records.some(record => record !== undefined)) throw error;
      }
    }
  } finally {
    removeTemporaryPath();
  }
  await rm(base, { recursive: true, force: true });
}
console.log(JSON.stringify({ environment: { node: process.version, platform: process.platform }, checks, passed: true, limits: 'Fixture session only; no live accounts, public ingress, autostart or live-session survival across restart.' }, null, 2));

#!/usr/bin/env node
/**
 * Disposable provider-conformance environment.
 *
 * - Runs the real bridge/MCP stack against deterministic ACP v1 and v2 fixtures.
 * - Probes installed CLIs through discovery and version commands without
 *   authenticating or creating a session.
 * - Checks whether installed ACP agents negotiate the v2 preview.
 *
 * No real provider credentials are read or written.
 */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { McpConnection } from '../dist/adapters/mcp.js';
import { discoverProviders, resolveExecutable } from '../dist/bridge/provider.js';
import { probeAcp } from '../dist/bridge/acp-discovery.js';
import { StdioWire } from '../dist/rpc.js';

const root = resolve('.');
const execute = promisify(execFile);
const base = await mkdtemp(join(tmpdir(), 'bridge-conformance-'));
const repo = join(base, 'repo');
const token = 'conformance-token-at-least-24-characters';
const fixtureV1 = join(root, 'tests/fixtures/acp-agent.mjs');
const fixtureV2 = join(root, 'tests/fixtures/acp-v2-agent.mjs');
const results = { fixtures: {}, real: {} };
let server;
let client;

async function startBridge() {
  await mkdir(repo);
  await execute('git', ['init'], { cwd: repo });
  await execute('git', ['config', 'user.name', 'Conformance'], { cwd: repo });
  await execute('git', ['config', 'user.email', 'conformance@example.invalid'], { cwd: repo });
  await writeFile(join(repo, 'README.md'), 'conformance fixture');
  await execute('git', ['add', '.'], { cwd: repo });
  await execute('git', ['commit', '-m', 'fixture'], { cwd: repo });
  const owner = join(base, 'owner.json');
  await writeFile(owner, JSON.stringify({
    stateDirectory: join(base, 'state'),
    roots: [{ directory: repo, verify: { executable: process.execPath, args: ['-e', "console.log('verified')"] } }],
    providers: {
      'fixture-v1': { executable: process.execPath, protocol: 'acp', models: ['fixture'], args: [fixtureV1], acpVersion: 1 },
      'fixture-v2': { executable: process.execPath, protocol: 'acp', models: ['fixture-v2'], args: [fixtureV2], acpVersion: 2 },
    },
  }));
  const child = spawn(process.execPath, [join(root, 'dist/index.js'), 'bridge-http', owner, '0'], {
    cwd: root, windowsHide: true, env: { ...process.env, MCP_SERVER_TOKEN: token },
  });
  let stderr = '';
  const url = await new Promise((accept, reject) => {
    const timer = setTimeout(() => reject(new Error(stderr)), 15000);
    child.stderr.on('data', chunk => {
      stderr += chunk;
      const match = stderr.match(/listening on (http:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); accept(match[1]); }
    });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`bridge exited ${code}: ${stderr}`)); });
  });
  return { child, url };
}

async function fixtureCase(provider, model, requestId) {
  const session = await client.call('agent_start', { provider, model, directory: repo, task: 'Conformance case', requestId });
  const events = [];
  let read;
  for (let i = 0; i < 100; i++) {
    read = await client.call('agent_read', { sessionId: session.id, detail: 'full' });
    events.push(...read.events);
    if (read.pending.length || ['awaiting_input', 'awaiting_review', 'failed', 'cancelled'].includes(read.status)) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const timeline = await client.call('agent_timeline', { sessionId: session.id });
  const cancelled = await client.call('agent_cancel', { sessionId: session.id });
  return {
    provider,
    session: session.id,
    nativeId: session.nativeId,
    status: cancelled.status,
    eventTypes: events.map(item => item.event.type),
    timelineTypes: timeline.events.map(item => item.event.type),
  };
}

async function version(command, args = []) {
  try {
    const result = await execute(command, [...args, '--version'], { timeout: 5000, windowsHide: true, maxBuffer: 64 * 1024 });
    return String(result.stdout || result.stderr || '').trim().split(/\r?\n/)[0].slice(0, 160);
  } catch (error) {
    return `unavailable: ${String(error.message || error).split(/\r?\n/)[0].slice(0, 160)}`;
  }
}

try {
  const bridge = await startBridge();
  server = bridge.child;
  client = await McpConnection.connect(bridge.url, token);

  const discovery = await client.call('agent_discover', { detail: 'compact' });
  results.fixtures.discovery = discovery.map(provider => ({
    id: provider.id, available: provider.available, protocol: provider.protocol,
    acpVersion: provider.acpVersion, models: provider.models,
  }));
  results.fixtures.v1 = await fixtureCase('fixture-v1', 'fixture', 'conformance-v1');
  results.fixtures.v2 = await fixtureCase('fixture-v2', 'fixture-v2', 'conformance-v2');

  const real = await discoverProviders({});
  results.real.discovery = real.map(provider => ({
    id: provider.id, available: provider.available, protocol: provider.protocol,
    acpVersion: provider.acpVersion, models: provider.models.length,
    acpAuthMethods: provider.acp?.authMethods.map(method => method.id) ?? [],
    reason: provider.reason,
  }));

  const versions = {};
  for (const id of ['codex', 'claude', 'opencode', 'grok']) {
    const launch = await resolveExecutable(id);
    versions[id] = launch ? await version(launch.executable, launch.args) : 'executable missing';
  }
  results.real.versions = versions;

  const acpTargets = {
    opencode: { command: 'opencode', args: ['acp'] },
    'grok-build': { command: 'grok', args: ['--permission-mode', 'default', 'agent', '--no-leader', 'stdio'] },
  };
  results.real.acpV2 = {};
  for (const [id, target] of Object.entries(acpTargets)) {
    const launch = await resolveExecutable(target.command);
    if (!launch) { results.real.acpV2[id] = 'executable missing'; continue; }
    try {
      const probe = await probeAcp(
        () => new StdioWire(launch.executable, [...launch.args, ...target.args], root),
        10000,
        2,
      );
      results.real.acpV2[id] = { negotiated: probe.protocolVersion, capabilities: probe.capabilities };
    } catch (error) {
      results.real.acpV2[id] = { negotiated: 'not-v2', reason: String(error.message || error).slice(0, 240) };
    }
  }

  const checks = {
    v1Session: Boolean(results.fixtures.v1.nativeId),
    v1Permission: results.fixtures.v1.eventTypes.includes('permission'),
    v2Session: Boolean(results.fixtures.v2.nativeId),
    v2Output: results.fixtures.v2.eventTypes.includes('output'),
    v2Tool: results.fixtures.v2.timelineTypes.includes('tool_call'),
    v2Plan: results.fixtures.v2.timelineTypes.includes('plan'),
    realDiscovery: results.real.discovery.some(provider => provider.available),
  };
  results.checks = checks;
  results.pass = Object.entries(checks).filter(([key]) => key !== 'realDiscovery').every(([, value]) => value === true);
  console.log(JSON.stringify({ environment: { node: process.version, platform: process.platform, temp: true }, ...results }, null, 2));
  process.exitCode = results.pass ? 0 : 1;
} finally {
  await client?.close().catch(() => {});
  if (server) {
    if (server.exitCode === null) {
      server.kill('SIGTERM');
      await new Promise(resolve => server.once('exit', resolve));
    }
  }
  await rm(base, { recursive: true, force: true }).catch(() => {});
}

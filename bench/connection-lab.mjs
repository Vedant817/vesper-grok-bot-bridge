#!/usr/bin/env node
/**
 * Local connection lab for the MCP surface used by remote bots.
 *
 * It verifies the transport shape every hosted bot must speak after the owner
 * ingress/tunnel and OAuth step: Streamable HTTP, legacy SSE fallback, bearer
 * rejection, session identity and tool calls. It does not emulate a provider's
 * hosted OAuth UI.
 */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { McpConnection } from '../dist/adapters/mcp.js';

const root = resolve('.');
const token = 'connection-lab-token-at-least-24-characters';
const base = await mkdtemp(join(tmpdir(), 'bridge-connection-lab-'));
const repo = join(base, 'repo');
let server;
const checks = {};

async function startBridge() {
  await mkdir(repo);
  execFileSync('git', ['init'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'Connection Lab'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'connection@example.invalid'], { cwd: repo });
  await writeFile(join(repo, 'README.md'), 'connection lab');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-m', 'fixture'], { cwd: repo });
  const owner = join(base, 'owner.json');
  await writeFile(owner, JSON.stringify({
    stateDirectory: join(base, 'state'),
    roots: [{ directory: repo, verify: { executable: process.execPath, args: ['-e', "console.log('verified')"] } }],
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

try {
  const bridge = await startBridge();
  server = bridge.child;

  const unauthenticated = await fetch(bridge.url.replace(/\/mcp$/, '/healthz'));
  checks.bearerRequired = unauthenticated.status === 401;

  const http = await McpConnection.connect(bridge.url, token);
  try {
    checks.streamableHttp = http.transportKind === 'http';
    const capabilities = await http.call('agent_capabilities', {});
    checks.toolDiscovery = Boolean(capabilities?.routes?.bridge?.available);
    checks.capabilityProfile = capabilities?.profile === 'grok-agent-bridge/2';
    checks.sessions = Array.isArray(await http.call('agent_sessions', {}));
  } finally { await http.close(); }

  const sse = await McpConnection.connect(bridge.url.replace(/\/mcp$/, '/sse'), token);
  try {
    checks.legacySse = sse.transportKind === 'sse';
    const capabilities = await sse.call('agent_capabilities', {});
    checks.sseToolCall = Boolean(capabilities?.routes?.bridge?.available);
  } finally { await sse.close(); }

  const health = await fetch(bridge.url.replace(/\/mcp$/, '/healthz'), { headers: { Authorization: `Bearer ${token}` } });
  const healthJson = await health.json();
  checks.healthz = health.status === 200 && healthJson.ok === true;
  checks.passed = Object.values(checks).every(Boolean);
  console.log(JSON.stringify({
    environment: { node: process.version, platform: process.platform, loopback: true },
    checks,
    note: 'Hosted bots still require owner HTTPS ingress/tunnel, OAuth authorization and their UI custom-connector step.',
  }, null, 2));
  process.exitCode = checks.passed ? 0 : 1;
} finally {
  if (server) {
    if (server.exitCode === null) {
      server.kill('SIGTERM');
      await new Promise(resolve => server.once('exit', resolve));
    }
  }
  await rm(base, { recursive: true, force: true }).catch(() => {});
}

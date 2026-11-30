#!/usr/bin/env node
/**
 * Session lifecycle benchmark: start and cancel fake ACP sessions through the
 * real bridge/MCP stack. This measures worktree creation, provider startup,
 * persistence and cancellation, not just HTTP transport.
 */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { McpConnection } from '../dist/adapters/mcp.js';

const root = resolve('.');
const token = 'session-benchmark-token-at-least-24';
const count = Number(process.env.SESSIONS || 6);
const concurrency = Math.max(1, Math.min(Number(process.env.CONCURRENCY || 1), count));
const base = await mkdtemp(join(tmpdir(), 'bridge-session-bench-'));
const repo = join(base, 'repo');
const results = [];
let server;
let client;

async function startBridge() {
  await mkdir(repo);
  execFileSync('git', ['init'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'Benchmark'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'bench@example.invalid'], { cwd: repo });
  await writeFile(join(repo, 'README.md'), 'session benchmark');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-m', 'fixture'], { cwd: repo });
  const owner = join(base, 'owner.json');
  await writeFile(owner, JSON.stringify({
    stateDirectory: join(base, 'state'),
    roots: [{ directory: repo, verify: { executable: process.execPath, args: ['-e', "console.log('ok')"] } }],
    providers: { fixture: { executable: process.execPath, protocol: 'acp', models: ['fixture'], args: [join(root, 'tests/fixtures/acp-agent.mjs')] } },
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
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`server exited ${code}: ${stderr}`)); });
  });
  return { child, url };
}

async function lifecycle(index) {
  const started = performance.now();
  const session = await client.call('agent_start', {
    provider: 'fixture', model: 'fixture', directory: repo,
    task: `lifecycle benchmark ${index}`, requestId: `session-bench-${index}`,
  });
  const startMs = performance.now() - started;
  const cancelStarted = performance.now();
  const cancelled = await client.call('agent_cancel', { sessionId: session.id });
  return { index, startMs, cancelMs: performance.now() - cancelStarted, status: cancelled.status };
}

try {
  const bridge = await startBridge();
  server = bridge.child;
  client = await McpConnection.connect(bridge.url, token);
  for (let offset = 0; offset < count; offset += concurrency) {
    const batch = Array.from({ length: Math.min(concurrency, count - offset) }, (_, i) => lifecycle(offset + i));
    results.push(...await Promise.all(batch));
  }
  const sortedStart = results.map(x => x.startMs).sort((a, b) => a - b);
  const sortedCancel = results.map(x => x.cancelMs).sort((a, b) => a - b);
  const percentile = (values, p) => values[Math.min(values.length - 1, Math.ceil(values.length * p) - 1)];
  console.log(JSON.stringify({
    environment: { node: process.version, platform: process.platform, sessions: count, concurrency },
    results,
    summary: {
      start_avg_ms: sortedStart.reduce((a, b) => a + b, 0) / sortedStart.length,
      start_p50_ms: percentile(sortedStart, 0.5),
      start_p95_ms: percentile(sortedStart, 0.95),
      cancel_avg_ms: sortedCancel.reduce((a, b) => a + b, 0) / sortedCancel.length,
      cancel_p95_ms: percentile(sortedCancel, 0.95),
    },
  }, null, 2));
} finally {
  await client?.close().catch(() => {});
  if (server) {
    server.kill('SIGTERM');
    await new Promise(resolve => server.once('exit', resolve));
  }
  await rm(base, { recursive: true, force: true }).catch(() => {});
}

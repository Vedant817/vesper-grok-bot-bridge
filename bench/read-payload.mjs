#!/usr/bin/env node
/**
 * Measure the real HTTP/MCP payload difference between compact reads and full
 * local snapshots on one fake ACP session.
 */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { McpConnection } from '../dist/adapters/mcp.js';

const root = resolve('.');
const token = 'payload-benchmark-token-at-least-24';
const base = await mkdtemp(join(tmpdir(), 'bridge-payload-bench-'));
const repo = join(base, 'repo');
let server;
let client;

async function startBridge() {
  await mkdir(repo);
  execFileSync('git', ['init'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'Benchmark'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'bench@example.invalid'], { cwd: repo });
  await writeFile(join(repo, 'README.md'), 'payload benchmark');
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

const sizes = value => Buffer.byteLength(JSON.stringify(value));
try {
  const bridge = await startBridge();
  server = bridge.child;
  client = await McpConnection.connect(bridge.url, token);
  const session = await client.call('agent_start', {
    provider: 'fixture', model: 'fixture', directory: repo,
    task: 'payload benchmark', requestId: 'payload-bench-1',
  });
  const summary = await client.call('agent_read', { sessionId: session.id });
  const full = await client.call('agent_read', { sessionId: session.id, detail: 'full' });
  const timeline = await client.call('agent_timeline', { sessionId: session.id });
  const output = {
    session: session.id,
    events: summary.events?.length,
    bytes: { summary: sizes(summary), full: sizes(full), timeline: sizes(timeline) },
    reduction_percent: Math.round((1 - sizes(summary) / sizes(full)) * 100),
    summary_has_task: Object.hasOwn(summary, 'task'),
    summary_tool_has_args: Boolean(summary.events?.find(e => e.event.type === 'tool_call')?.event.args),
    full_has_task: Object.hasOwn(full, 'task'),
  };
  console.log(JSON.stringify(output, null, 2));
  await client.call('agent_cancel', { sessionId: session.id });
} finally {
  await client?.close().catch(() => {});
  if (server) {
    server.kill('SIGTERM');
    await new Promise(resolve => server.once('exit', resolve));
  }
  await rm(base, { recursive: true, force: true }).catch(() => {});
}

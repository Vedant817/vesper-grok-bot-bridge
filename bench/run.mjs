#!/usr/bin/env node
/**
 * Reproducible bridge transport benchmark.
 *
 * Prerequisites:
 *   - built dist: npm run build
 *   - k6 on PATH (or K6_BIN)
 *   - Toxiproxy server for weak-network scenarios (TOXIPROXY_BIN)
 *
 * The harness uses a disposable repository, fake ACP provider, fresh bridge
 * state per scenario, and writes only summaries/logs under bench/results.
 */
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const benchDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(benchDir, '..');
const resultsRoot = join(benchDir, 'results');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const resultDir = join(resultsRoot, stamp);
const k6 = process.env.K6_BIN || 'k6';
const toxiproxy = process.env.TOXIPROXY_BIN || join(benchDir, '.bin', 'toxiproxy-server.exe');
const token = 'benchmark-token-at-least-24-characters';
const fixture = join(root, 'tests', 'fixtures', 'acp-agent.mjs');
const scenarios = {
  baseline: { mode: 'baseline', vus: 10, duration: '20s', timeout: '15000ms', toxics: [] },
  handshake: { mode: 'handshake', vus: 100, duration: '30s', timeout: '15000ms', toxics: [] },
  latency: {
    mode: 'tool', vus: 8, duration: '20s', timeout: '20000ms',
    toxics: [
      { type: 'latency', stream: 'downstream', attributes: { latency: 150, jitter: 50 } },
      { type: 'latency', stream: 'upstream', attributes: { latency: 150, jitter: 50 } },
    ],
  },
  bandwidth: {
    mode: 'tool', vus: 8, duration: '20s', timeout: '20000ms',
    toxics: [
      { type: 'bandwidth', stream: 'downstream', attributes: { rate: 64 } },
      { type: 'bandwidth', stream: 'upstream', attributes: { rate: 64 } },
    ],
  },
  loss: {
    mode: 'reconnect', vus: 8, duration: '20s', timeout: '10000ms',
    toxics: [
      { type: 'packet_loss', stream: 'downstream', attributes: { loss_rate: 0.05, correlation: 0.1 } },
      { type: 'packet_loss', stream: 'upstream', attributes: { loss_rate: 0.05, correlation: 0.1 } },
    ],
  },
  loss1: {
    mode: 'reconnect', vus: 8, duration: '20s', timeout: '10000ms',
    toxics: [
      { type: 'packet_loss', stream: 'downstream', attributes: { loss_rate: 0.01, correlation: 0.05 } },
      { type: 'packet_loss', stream: 'upstream', attributes: { loss_rate: 0.01, correlation: 0.05 } },
    ],
  },
  'loss1-backoff': {
    mode: 'reconnect', vus: 8, duration: '20s', timeout: '10000ms', backoff: true,
    toxics: [
      { type: 'packet_loss', stream: 'downstream', attributes: { loss_rate: 0.01, correlation: 0.05 } },
      { type: 'packet_loss', stream: 'upstream', attributes: { loss_rate: 0.01, correlation: 0.05 } },
    ],
  },
};
const order = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(scenarios);

let server;
let toxiproxyProcess;
let base;
const servers = new Set();

function run(command, args, options = {}) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, { ...options, shell: false });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Command timed out: ${command} ${args.join(' ')}`));
    }, 180000);
    child.stdout?.on('data', chunk => { stdout += chunk; });
    child.stderr?.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); accept({ code, stdout, stderr }); });
  });
}

async function waitFor(url, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { const response = await fetch(url); if (response.ok) return; } catch { /* retry */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function startToxiproxy() {
  if (toxiproxyProcess) return;
  await mkdir(dirname(toxiproxy), { recursive: true });
  toxiproxyProcess = spawn(toxiproxy, ['-host', '127.0.0.1', '-port', '18474'], { windowsHide: true });
  toxiproxyProcess.stderr?.on('data', chunk => process.stderr.write(`[toxiproxy] ${chunk}`));
  await waitFor('http://127.0.0.1:18474/version');
}

async function createProxy(upstreamPort, name) {
  const response = await fetch('http://127.0.0.1:18474/proxies', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, listen: '127.0.0.1:0', upstream: `127.0.0.1:${upstreamPort}`, enabled: true }),
  });
  if (!response.ok) throw new Error(`Toxiproxy create failed: ${response.status} ${await response.text()}`);
  const proxy = await response.json();
  return { name, listen: proxy.listen, port: Number(new URL(`http://${proxy.listen}`).port) };
}

async function addToxic(proxyName, toxic) {
  const response = await fetch(`http://127.0.0.1:18474/proxies/${proxyName}/toxics`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...toxic, toxicity: 1.0 }),
  });
  if (!response.ok) throw new Error(`Toxiproxy toxic failed: ${response.status} ${await response.text()}`);
}

async function deleteProxy(name) {
  await fetch(`http://127.0.0.1:18474/proxies/${name}`, { method: 'DELETE' }).catch(() => {});
}

async function startBridge() {
  const state = join(base, `state-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const owner = join(base, `owner-${Math.random().toString(16).slice(2)}.json`);
  await writeFile(owner, JSON.stringify({
    stateDirectory: state,
    roots: [{ directory: join(base, 'repo'), verify: { executable: process.execPath, args: ['-e', "console.log('verified')"] } }],
    providers: {
      fixture: { executable: process.execPath, protocol: 'acp', models: ['fixture'], args: [fixture] },
    },
  }));
  const child = spawn(process.execPath, [join(root, 'dist', 'index.js'), 'bridge-http', owner, '0'], {
    cwd: root,
    windowsHide: true,
    env: { ...process.env, MCP_SERVER_TOKEN: token },
  });
  let stderr = '';
  const url = await new Promise((accept, reject) => {
    const timer = setTimeout(() => reject(new Error(`Bridge did not start: ${stderr}`)), 15000);
    child.stderr.on('data', chunk => {
      stderr += chunk;
      const match = stderr.match(/listening on (http:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); accept(match[1]); }
    });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Bridge exited ${code}: ${stderr}`)); });
  });
  servers.add(child);
  return { child, url, port: Number(new URL(url).port) };
}

async function stopBridge(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise(resolve => {
    const timer = setTimeout(() => { child.kill(); resolve(); }, 3000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
  servers.delete(child);
}

function summarize(summary) {
  const metric = name => summary?.metrics?.[name];
  const duration = metric('http_req_duration') || {};
  const requests = metric('http_reqs') || {};
  const failed = metric('http_req_failed') || {};
  const checks = metric('checks') || {};
  return {
    http_reqs: requests.count,
    http_rate: requests.rate,
    failed_rate: failed.value,
    duration_avg_ms: duration.avg,
    duration_p50_ms: duration.med,
    duration_p95_ms: duration['p(95)'],
    duration_p99_ms: duration['p(99)'],
    max_ms: duration.max,
    checks_passes: checks.passes,
    checks_fails: checks.fails,
    iterations: metric('iterations')?.count,
    init_failures: metric('mcp_init_failures')?.count,
    reconnects: metric('mcp_reconnects')?.count,
  };
}

async function metricSnapshot(child) {
  if (process.platform !== 'win32') return {};
  const result = spawnSync('powershell', ['-NoProfile', '-Command', `$p=Get-Process -Id ${child.pid} -ErrorAction SilentlyContinue; if($p){"$($p.WorkingSet64),$($p.CPU)"}`], { encoding: 'utf8' });
  const [rss, cpu] = String(result.stdout || '').trim().split(',');
  return { rss_bytes: Number(rss) || undefined, cpu_seconds: Number(cpu) || undefined };
}

async function runScenario(name) {
  const scenario = scenarios[name];
  if (!scenario) throw new Error(`Unknown scenario: ${name}`);
  const bridge = await startBridge();
  let proxy;
  try {
    let target = bridge.url;
    if (scenario.toxics.length) {
      await startToxiproxy();
      proxy = await createProxy(bridge.port, `bridge-${name}-${Date.now()}`);
      target = `http://127.0.0.1:${proxy.port}/mcp`;
      for (const toxic of scenario.toxics) await addToxic(proxy.name, toxic);
    }
    const summaryPath = join(resultDir, `${name}.summary.json`);
    const started = Date.now();
    const result = await run(k6, ['run', '--summary-export', summaryPath, join(benchDir, 'mcp.js')], {
      cwd: root,
      env: {
        ...process.env,
        BASE_URL: target,
        TOKEN: token,
        MODE: scenario.mode,
        VUS: String(scenario.vus),
        DURATION: scenario.duration,
        TIMEOUT: scenario.timeout,
        ...(scenario.backoff ? { BACKOFF: '1' } : {}),
        ...(process.env.DEBUG ? { DEBUG: process.env.DEBUG } : {}),
      },
      windowsHide: true,
    });
    const elapsedMs = Date.now() - started;
    let summary;
    try { summary = JSON.parse(await readFile(summaryPath, 'utf8')); } catch { /* threshold or startup failure */ }
    const report = {
      scenario: name,
      config: scenario,
      target: proxy ? 'toxiproxy' : 'direct',
      elapsed_ms: elapsedMs,
      exit_code: result.code,
      metrics: summarize(summary),
      server: await metricSnapshot(bridge.child),
      k6_stdout: result.stdout.slice(-4000),
      k6_stderr: result.stderr.slice(-4000),
    };
    await writeFile(join(resultDir, `${name}.json`), JSON.stringify(report, null, 2));
    return report;
  } finally {
    if (proxy) await deleteProxy(proxy.name);
    await stopBridge(bridge.child);
  }
}

try {
  await mkdir(resultsRoot, { recursive: true });
  await mkdir(resultDir, { recursive: true });
  base = await mkdtemp(join(tmpdir(), 'bridge-bench-'));
  const repo = join(base, 'repo');
  await mkdir(repo);
  execFileSync('git', ['init'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'Benchmark'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'bench@example.invalid'], { cwd: repo });
  await writeFile(join(repo, 'README.md'), 'benchmark fixture');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-m', 'fixture'], { cwd: repo });

  const toxiproxyCheck = spawnSync(toxiproxy, ['-version'], { encoding: 'utf8' });
  const environment = {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    k6: (await run(k6, ['version'])).stdout.trim(),
    toxiproxy: String(toxiproxyCheck.stdout || toxiproxyCheck.stderr || '').trim() || 'not available',
    result_dir: resultDir,
  };
  await writeFile(join(resultDir, 'environment.json'), JSON.stringify(environment, null, 2));
  const reports = [];
  for (const name of order) reports.push(await runScenario(name));
  await writeFile(join(resultDir, 'summary.json'), JSON.stringify(reports, null, 2));
  console.log(JSON.stringify({ resultDir, reports }, null, 2));
} finally {
  for (const child of servers) await stopBridge(child);
  if (toxiproxyProcess) {
    toxiproxyProcess.kill();
    await new Promise(resolve => toxiproxyProcess.once('exit', resolve));
  }
  if (base) await rm(base, { recursive: true, force: true }).catch(() => {});
}

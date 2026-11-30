import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = __ENV.BASE_URL;
const TOKEN = __ENV.TOKEN;
const MODE = __ENV.MODE || 'tool';
const PROTOCOL = '2025-06-18';
const VUS = Number(__ENV.VUS || 10);
const DURATION = __ENV.DURATION || '20s';
const TIMEOUT = __ENV.TIMEOUT || '15000ms';
const durationMs = Number(String(DURATION).replace(/s$/, '')) * 1000;
const BACKOFF = __ENV.BACKOFF === '1';
const initFailures = new Counter('mcp_init_failures');
const reconnects = new Counter('mcp_reconnects');

let session;
let nextId = 1;
let backoffMs = 100;

export const options = {
  scenarios: {
    mcp: MODE === 'handshake'
      ? { executor: 'per-vu-iterations', vus: VUS, iterations: 1, maxDuration: '45s' }
      : { executor: 'per-vu-iterations', vus: VUS, iterations: 1, maxDuration: `${durationMs + 45000}ms` },
  },
  thresholds: MODE === 'baseline'
    ? { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<1000'] }
    : {},
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
};

function headers(extra = {}) {
  return {
    Authorization: `Bearer ${TOKEN}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': PROTOCOL,
    ...extra,
  };
}

function header(response, name) {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(response.headers || {})) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

function parseJsonRpc(response) {
  const type = header(response, 'content-type') || '';
  if (type.includes('text/event-stream')) {
    const lines = String(response.body || '').split(/\r?\n/).filter(line => line.startsWith('data:'));
    for (let i = lines.length - 1; i >= 0; i--) {
      try { return JSON.parse(lines[i].slice(5).trim()); } catch { /* try the previous event */ }
    }
    return undefined;
  }
  try { return JSON.parse(response.body); } catch { return undefined; }
}

function request(method, params) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params });
  return http.post(BASE, body, {
    headers: headers(session ? { 'Mcp-Session-Id': session } : {}),
    timeout: TIMEOUT,
    tags: { name: `mcp_${method}` },
  });
}

function initialize() {
  const response = request('initialize', {
    protocolVersion: PROTOCOL,
    capabilities: {},
    clientInfo: { name: 'vesper-k6-bench', version: '1.0.0' },
  });
  const json = parseJsonRpc(response);
  const id = header(response, 'mcp-session-id');
  if (__ENV.DEBUG) console.log(JSON.stringify({ status: response.status, headers: response.headers, body: String(response.body || '').slice(0, 500), json, id }));
  const ok = check(response, {
    'initialize status 200': r => r.status === 200,
    'initialize result': () => Boolean(json?.result),
    'session id present': () => Boolean(id),
  });
  if (!ok || !id) { initFailures.add(1); return false; }
  session = id;
  const notification = http.post(BASE, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), {
    headers: headers({ 'Mcp-Session-Id': session }),
    timeout: TIMEOUT,
    tags: { name: 'mcp_initialized' },
  });
  check(notification, { 'initialized accepted': r => r.status === 202 || r.status === 200 });
  return true;
}

function recover() {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (initialize()) { backoffMs = 100; return true; }
    if (!BACKOFF) return false;
    const delay = Math.min(2000, backoffMs + Math.random() * backoffMs);
    sleep(delay / 1000);
    backoffMs = Math.min(2000, backoffMs * 2);
  }
  return false;
}

function toolCall() {
  const response = http.post(BASE, JSON.stringify({
    jsonrpc: '2.0',
    id: nextId++,
    method: 'tools/call',
    params: { name: 'agent_capabilities', arguments: {} },
  }), {
    headers: headers({ 'Mcp-Session-Id': session }),
    timeout: TIMEOUT,
    tags: { name: 'mcp_tools_call' },
  });
  const json = parseJsonRpc(response);
  return { response, json, ok: response.status === 200 && Boolean(json?.result) };
}

export default function () {
  if (!initialize()) {
    if (!BACKOFF || !recover()) return;
  }
  if (MODE === 'handshake') return;

  const deadline = Date.now() + durationMs;
  while (Date.now() < deadline) {
    let result = toolCall();
    if (!result.ok && MODE.startsWith('reconnect')) {
      reconnects.add(1);
      session = undefined;
      if (!recover()) return;
      result = toolCall();
    }
    if (result.ok) backoffMs = 100;
    check(result.response, {
      'tool call status 200': r => r.status === 200,
      'tool result present': () => Boolean(result.json?.result),
    });
    if (__ENV.THINK_MS) sleep(Number(__ENV.THINK_MS) / 1000);
  }
}

export function teardown() {
  if (!session) return;
  http.del(BASE, null, { headers: headers({ 'Mcp-Session-Id': session }), timeout: '3000ms', tags: { name: 'mcp_delete' } });
}

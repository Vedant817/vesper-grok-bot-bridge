import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import express from 'express';
import type { Server } from 'node:http';
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Reasoner, RunResult } from './contracts.js';
import { classifyPermission, Redactor } from './safety.js';
import type { BridgeService } from './bridge/service.js';
import { registerBridgeTools } from './bridge/tools.js';
import type { TaskRouter } from './bridge/router.js';
import type { T3Spawner } from './bridge/t3-spawn.js';

export interface Services {
  bridge?: BridgeService;
  router?: TaskRouter;
  t3?: T3Spawner;
  repository: string;
  reasoner?: Reasoner;
  redactor: Redactor;
  run?: (goal: string, signal: AbortSignal) => Promise<RunResult & { worktree: string }>;
}
export function createMcpServer(services: Services): McpServer {
  const server = new McpServer({ name: 'grok-autonomous-supervisor', version: '0.1.0' });
  if (services.bridge) { registerBridgeTools(server, services.bridge, services.redactor, services.router, services.t3); return server; }
  const result = (value: unknown) => ({ content: [{ type: 'text' as const, text: services.redactor.json(value) }] });
  const lifetime = new AbortController();
  server.server.onclose = () => lifetime.abort(new Error('MCP session closed'));
  const guarded = async (work: () => Promise<unknown>) => { try { return result(await work()); } catch { return { isError: true, content: [{ type: 'text' as const, text: 'Operation failed; inspect local configuration and redacted run evidence.' }] }; } };
  server.registerTool('permission_evaluate', {
    description: 'Classify a structured operation using deterministic safety policy. Reports a verdict; never executes the operation.',
    inputSchema: { executable: z.string().max(256).optional(), args: z.array(z.string().max(4096)).max(100).optional(), command: z.string().max(8192).optional(), cwd: z.string().max(4096) },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
  }, async request => result(classifyPermission(request, services.repository)));
  server.registerTool('question_resolve', {
    description: 'Resolve a technical question against supplied non-sensitive context with the configured Grok model. Cannot grant permissions.',
    inputSchema: { question: z.string().min(1).max(2000), context: z.string().max(6000), options: z.array(z.string().max(256)).max(20).optional() },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true }
  }, async ({ question, context, options }, extra) => {
    return guarded(async () => {
      if (!services.reasoner) throw new Error('Grok model is not configured');
      return { answer: await services.reasoner.answer(services.redactor.redact(question), services.redactor.redact(context), options?.map(o => services.redactor.redact(o)), AbortSignal.any([extra.signal, lifetime.signal])) };
    });
  });
  if (services.run) server.registerTool('supervisor_run', {
    description: 'Run one bounded task in a fresh git worktree using the owner-configured worker and verifier. Retains worktree; never merges or pushes.',
    inputSchema: { goal: z.string().min(1).max(4000) },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
  }, async ({ goal }, extra) => guarded(() => services.run!(goal, AbortSignal.any([extra.signal, lifetime.signal]))));
  return server;
}
export async function serveStdio(services: Services): Promise<McpServer> {
  const server = createMcpServer(services); await server.connect(new StdioServerTransport()); return server;
}
export interface HttpServeOptions { idleMs?: number; maxSessions?: number }
interface HttpSession { server: McpServer; transport: StreamableHTTPServerTransport; timer?: NodeJS.Timeout; lastSeen: number; requests: number; inFlight: number }
export async function serveHttp(services: Services, token: string, port = 0, options: HttpServeOptions = {}): Promise<{ server: Server; url: string; close: () => Promise<void> }> {
  if (token.length < 24) throw new Error('MCP_SERVER_TOKEN must contain at least 24 characters');
  const app = express(), expected = createHash('sha256').update(`Bearer ${token}`).digest();
  const live = new Set<McpServer>();
  const httpSessions = new Map<string, HttpSession>();
  const sessions = new Map<string, { server: McpServer; transport: SSEServerTransport; timer: NodeJS.Timeout }>();
  const configuredIdle = Number(process.env.MCP_SESSION_IDLE_MS);
  const idleMs = options.idleMs ?? (Number.isFinite(configuredIdle) && configuredIdle >= 1000 ? configuredIdle : 900000);
  const maxSessions = options.maxSessions ?? 16;
  if (!Number.isFinite(idleMs) || idleMs < 1000 || idleMs > 86400000) throw new Error('idleMs must be between 1000 and 86400000');
  if (!Number.isSafeInteger(maxSessions) || maxSessions < 1 || maxSessions > 1000) throw new Error('maxSessions must be between 1 and 1000');
  const counters = { initialized: 0, rejected: 0, expired: 0, deleted: 0, requests: 0 };
  const release = (id: string, reason?: 'expired') => {
    const session = httpSessions.get(id);
    if (!session || session.inFlight > 0) return;
    clearTimeout(session.timer);
    httpSessions.delete(id);
    live.delete(session.server);
    if (reason === 'expired') counters.expired++;
    void session.server.close().catch(() => {});
  };
  const touch = (id: string, session: HttpSession) => {
    session.lastSeen = Date.now();
    clearTimeout(session.timer);
    if (session.inFlight > 0) return;
    session.timer = setTimeout(() => release(id, 'expired'), idleMs);
    session.timer.unref();
  };
  const reapIdle = () => {
    const now = Date.now();
    for (const [id, session] of httpSessions) if (session.inFlight === 0 && now - session.lastSeen >= idleMs) release(id, 'expired');
  };
  app.use((req, res, next) => {
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(req.hostname)) { res.status(403).end(); return; }
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) { res.status(403).end(); return; }
    if (!timingSafeEqual(createHash('sha256').update(req.headers.authorization ?? '').digest(), expected)) { res.status(401).json({ error: 'Unauthorized' }); return; }
    next();
  });
  app.get('/healthz', (_req, res) => res.json({ ok: true, sessions: live.size, httpSessions: httpSessions.size, idleMs, maxSessions, counters }));
  app.use(express.json({ limit: '64kb' }));
  app.all('/mcp', async (req, res) => {
    const sessionId = req.headers['mcp-session-id'];
    let session = typeof sessionId === 'string' ? httpSessions.get(sessionId) : undefined;
    if (session) {
      session.requests++;
      counters.requests++;
    } else {
      if (sessionId) { res.status(404).end(); return; }
      if (req.method !== 'POST' || req.body?.method !== 'initialize') { res.status(405).end(); return; }
      reapIdle();
      if (live.size >= maxSessions) {
        counters.rejected++;
        res.setHeader('Retry-After', '1');
        res.status(429).json({ error: 'Too many MCP sessions', retryAfter: 1 });
        return;
      }
      const server = createMcpServer(services); live.add(server);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, onsessioninitialized: id => { httpSessions.set(id, session!); counters.initialized++; touch(id, session!); } });
      session = { server, transport, lastSeen: Date.now(), requests: 0, inFlight: 0 };
      const previous = server.server.onclose;
      server.server.onclose = () => { previous?.(); live.delete(server); if (transport.sessionId) httpSessions.delete(transport.sessionId); clearTimeout(session?.timer); };
      try { await server.connect(transport); } catch { live.delete(server); await server.close().catch(() => {}); res.status(500).end(); return; }
    }
    const current = session;
    // POST response streams represent outstanding RPCs. A passive GET event
    // subscription must not prevent an otherwise idle session from expiring.
    if (req.method === 'POST') {
      current.inFlight++;
      let finished = false;
      const complete = () => {
        if (finished) return;
        finished = true;
        res.off('finish', complete); res.off('close', complete);
        current.inFlight--;
        const id = current.transport.sessionId;
        if (id && httpSessions.get(id) === current) touch(id, current);
      };
      res.once('finish', complete); res.once('close', complete);
    }
    if (current.transport.sessionId) touch(current.transport.sessionId, current);
    try {
      await session.transport.handleRequest(req, res, req.body);
      if (req.method === 'DELETE') counters.deleted++;
      if (!session.transport.sessionId) await session.server.close();
    }
    catch { await session.server.close().catch(() => {}); if (!res.headersSent) res.status(500).json({ error: 'MCP request failed' }); }
  });
  app.get('/sse', async (_req, res) => {
    reapIdle();
    if (live.size >= maxSessions) { counters.rejected++; res.setHeader('Retry-After', '1'); res.status(429).json({ error: 'Too many MCP sessions', retryAfter: 1 }); return; }
    const server = createMcpServer(services), transport = new SSEServerTransport('/messages', res);
    live.add(server);
    const timer = setTimeout(() => { sessions.delete(transport.sessionId); live.delete(server); void server.close().catch(() => {}); }, 600000); timer.unref();
    sessions.set(transport.sessionId, { server, transport, timer });
    res.on('close', () => { sessions.delete(transport.sessionId); live.delete(server); clearTimeout(timer); void server.close().catch(() => {}); });
    try { await server.connect(transport); } catch { clearTimeout(timer); sessions.delete(transport.sessionId); live.delete(server); await server.close().catch(() => {}); }
  });
  app.post('/messages', async (req, res) => {
    const session = sessions.get(String(req.query.sessionId));
    if (!session) { res.status(404).end(); return; }
    try { await session.transport.handlePostMessage(req, res, req.body); }
    catch { if (!res.headersSent) res.status(400).end(); }
  });
  app.use((_error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(400).json({ error: 'Invalid request' }); });
  const server = await new Promise<Server>((resolve, reject) => { const listener = app.listen(port, '127.0.0.1', () => resolve(listener)); listener.once('error', reject); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('HTTP bind failed');
  return { server, url: `http://127.0.0.1:${address.port}`, close: async () => {
    for (const session of httpSessions.values()) clearTimeout(session.timer);
    httpSessions.clear();
    for (const session of sessions.values()) { clearTimeout(session.timer); await session.server.close().catch(() => {}); }
    sessions.clear(); await Promise.all([...live].map(s => s.close().catch(() => {}))); live.clear();
    server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } };
}

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { bridgeApplication } from '../src/bridge/application.js';
import { serveHttp } from '../src/server.js';
import { McpConnection } from '../src/adapters/mcp.js';
import { git } from '../src/worktree.js';

async function fakeT3(): Promise<{ url: string; calls: { name: string; args: Record<string, unknown> }[]; close: () => Promise<void> }> {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const app = express();
  app.use(express.json({ limit: '64kb' }));
  const sessions = new Map<string, { server: McpServer; transport: StreamableHTTPServerTransport }>();
  app.all('/mcp', async (req, res) => {
    if (req.headers.authorization !== 'Bearer t3-test-token') { res.status(401).end(); return; }
    const sid = req.headers['mcp-session-id'];
    let session = typeof sid === 'string' ? sessions.get(sid) : undefined;
    if (!session) {
      if (sid !== undefined || req.method !== 'POST' || req.body?.method !== 'initialize') { res.status(405).end(); return; }
      const server = new McpServer({ name: 'fake-t3', version: '1.0.0' });
      server.registerTool('t3_project_list', { description: 'projects', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: JSON.stringify({ projects: [{ id: 'project-1', title: 'Project One' }] }) }] }));
      server.registerTool('orchestrator_capabilities', { description: 'capabilities', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: JSON.stringify({ providers: [{ providerInstanceId: 'codex', displayName: 'Codex', models: [{ id: 'model-1' }], canRunChildTask: true }] }) }] }));
      server.registerTool('t3_thread_launch', { description: 'launch', inputSchema: { projectId: z.string(), title: z.string(), message: z.string(), modelSelection: z.object({ instanceId: z.string(), model: z.string() }).passthrough(), runtimeMode: z.string(), workspaceStrategy: z.record(z.string(), z.unknown()).optional() } }, async args => {
        calls.push({ name: 't3_thread_launch', args: args as Record<string, unknown> });
        return { content: [{ type: 'text', text: JSON.stringify({ threadId: 'thread-1', runId: 'run-1', projectId: args.projectId, status: 'starting', modelSelection: args.modelSelection }) }] };
      });
      server.registerTool('t3_thread_interrupt', { description: 'interrupt', inputSchema: { threadId: z.string() } }, async args => { calls.push({ name: 't3_thread_interrupt', args: args as Record<string, unknown> }); return { content: [{ type: 'text', text: '{}' }] }; });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, onsessioninitialized: id => { sessions.set(id, session!); } });
      session = { server, transport };
      await server.connect(transport);
    }
    await session.transport.handleRequest(req, res, req.body);
  });
  const listener: Server = await new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
  const address = listener.address();
  if (!address || typeof address === 'string') throw new Error('fake T3 bind failed');
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    calls,
    close: async () => {
      for (const session of sessions.values()) await session.server.close().catch(() => {});
      sessions.clear();
      listener.closeAllConnections();
      await new Promise<void>((resolveClose, reject) => listener.close(error => error ? reject(error) : resolveClose()));
    },
  };
}

describe('T3 spawn over the real MCP transport', () => {
  let base: string | undefined;
  let t3: Awaited<ReturnType<typeof fakeT3>> | undefined;
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 't3-spawn-mcp-'));
    t3 = await fakeT3();
    process.env.T3_TEST_TOKEN = 't3-test-token';
  });
  afterEach(async () => {
    delete process.env.T3_TEST_TOKEN;
    await t3?.close();
    if (base) await rm(base, { recursive: true, force: true });
  });

  it('exposes the compact T3 route and spawns exactly once through T3 MCP', async () => {
    const repository = join(base!, 'repository');
    await mkdir(repository);
    await git(repository, ['init']);
    await git(repository, ['config', 'user.name', 'Bridge Test']);
    await git(repository, ['config', 'user.email', 'bridge@example.invalid']);
    await writeFile(join(repository, 'README.md'), 'fixture');
    await git(repository, ['add', '.']);
    await git(repository, ['commit', '-m', 'fixture']);
    const missing = { executable: join(base!, 'not-installed') };
    const services = await bridgeApplication({
      stateDirectory: join(base!, 'state'),
      roots: [{ directory: repository, verify: { executable: process.execPath, args: ['-e', 'process.exit(0)'] } }],
      providers: { codex: missing, opencode: missing, claude: missing, 'grok-build': missing },
      t3: { projectId: 'project-1', endpoint: t3!.url, tokenEnv: 'T3_TEST_TOKEN' },
    });
    const token = 't3-spawn-test-token-at-least-24-characters';
    const host = await serveHttp(services, token);
    const client = await McpConnection.connect(host.url + '/mcp', token);
    try {
      const tools = await client.client.listTools();
      expect(tools.tools.some(tool => tool.name === 'agent_t3_spawn')).toBe(true);
      const capabilities = await client.call<any>('agent_capabilities', {});
      expect(capabilities.routes.t3).toMatchObject({ available: true, tools: ['agent_t3_projects', 'agent_t3_spawn'] });
      const projects = await client.call<any>('agent_t3_projects', { limit: 10 });
      expect(projects.projects).toEqual([{ id: 'project-1', title: 'Project One' }]);
      const input = { projectId: 'project-1', provider: 't3:codex', model: 'model-1', task: 'Spawn the fixture', requestId: 'mcp-spawn-1' };
      const first = await client.call<any>('agent_t3_spawn', input);
      expect(first).toMatchObject({ threadId: 'thread-1', runId: 'run-1', provider: 'codex', model: 'model-1', mutationState: 'submitted', replayed: false });
      const second = await client.call<any>('agent_t3_spawn', input);
      expect(second).toMatchObject({ threadId: 'thread-1', replayed: true });
      expect(t3!.calls.filter(call => call.name === 't3_thread_launch')).toHaveLength(1);
      expect(t3!.calls.find(call => call.name === 't3_thread_launch')!.args).toMatchObject({
        projectId: 'project-1',
        runtimeMode: 'approval-required',
        workspaceStrategy: { type: 'root' },
      });
    } finally {
      await client.close();
      await services.bridge.close();
      await host.close();
    }
  }, 30000);
});

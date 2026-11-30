import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { T3Spawner, t3SpawnInputSchema, type T3Connector } from '../src/bridge/t3-spawn.js';
import type { ToolCaller } from '../src/adapters/mcp.js';
import { Redactor } from '../src/safety.js';

interface FakeState {
  calls: { name: string; args: Record<string, unknown> }[];
  projects?: number;
  projectIds?: string[];
  launch?: (args: Record<string, unknown>) => unknown;
  interrupt?: () => unknown;
}

function fake(state: FakeState): ToolCaller {
  return {
    async call<T = any>(name: string, args: Record<string, unknown>): Promise<T> {
      state.calls.push({ name, args });
      if (name === 't3_project_list') {
        const projects = Array.from({ length: state.projects ?? 2 }, (_, i) => ({ id: `p${i + 1}`, title: `Project ${i + 1}` }));
        return { projects: state.projectIds ? state.projectIds.map(id => ({ id })) : projects } as T;
      }
      if (name === 'orchestrator_capabilities') {
        return { providers: [{ providerInstanceId: 'codex', displayName: 'Codex', models: [{ id: 'model-1' }], canRunChildTask: true }] } as T;
      }
      if (name === 't3_thread_launch') return (state.launch ? state.launch(args) : { threadId: 'thread-1', projectId: args.projectId, runId: 'run-1', status: 'starting', modelSelection: { instanceId: 'codex', model: 'model-1' } }) as T;
      if (name === 't3_thread_interrupt') return (state.interrupt ? state.interrupt() : {}) as T;
      throw new Error(`Unexpected ${name}`);
    },
    async close() {},
  };
}

const input = {
  projectId: 'p1',
  provider: 't3:codex',
  model: 'model-1',
  task: 'Implement the fixture',
  requestId: 'spawn-1',
};

describe('native T3 spawn receipts', () => {
  let base: string | undefined;
  afterEach(async () => { if (base) await rm(base, { recursive: true, force: true }); });

  async function create(state: FakeState, connector?: T3Connector) {
    base = await mkdtemp(join(tmpdir(), 't3-spawn-'));
    const connect = connector ?? (async () => fake(state));
    return { spawner: await T3Spawner.create({ projectId: 'p1' }, base, connect), dir: base };
  }

  it('spawns through T3 MCP only, with an exact provider/model and safe workspace default', async () => {
    const state: FakeState = { calls: [] };
    const { spawner } = await create(state);
    const result = await spawner.spawn(t3SpawnInputSchema.parse(input));
    expect(result).toMatchObject({
      threadId: 'thread-1', runId: 'run-1', projectId: 'p1', provider: 'codex', model: 'model-1',
      mutationState: 'submitted', replayed: false,
    });
    const launch = state.calls.find(call => call.name === 't3_thread_launch')!;
    expect(launch.args).toMatchObject({
      projectId: 'p1',
      modelSelection: { instanceId: 'codex', model: 'model-1' },
      runtimeMode: 'approval-required',
      workspaceStrategy: { type: 'root' },
    });
    expect(state.calls.some(call => call.name === 'agent_start')).toBe(false);
    expect(result.receiptId).toMatch(/^[a-f0-9]{16}$/);
  });

  it('replays a completed request without another launch and rejects changed input', async () => {
    const state: FakeState = { calls: [] };
    const { spawner, dir } = await create(state);
    const first = await spawner.spawn(t3SpawnInputSchema.parse(input));
    const second = await spawner.spawn(t3SpawnInputSchema.parse(input));
    expect(second).toMatchObject({ threadId: first.threadId, replayed: true });
    expect(state.calls.filter(call => call.name === 't3_thread_launch')).toHaveLength(1);
    await expect(spawner.spawn(t3SpawnInputSchema.parse({ ...input, task: 'different' }))).rejects.toThrow('T3_SPAWN_REQUEST_CONFLICT');
    const restarted = await T3Spawner.create({ projectId: 'p1' }, dir, async () => fake({ calls: [] }));
    expect(await restarted.spawn(t3SpawnInputSchema.parse(input))).toMatchObject({ threadId: first.threadId, replayed: true });
    expect(JSON.parse(await readFile(join(dir, 't3-spawns.json'), 'utf8')).receipts[0].state).toBe('complete');
  });

  it('never replays an uncertain launch', async () => {
    const state: FakeState = { calls: [], launch: () => { throw new Error('socket closed after send'); } };
    const { spawner } = await create(state);
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_UNCERTAIN');
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_UNCERTAIN');
    expect(state.calls.filter(call => call.name === 't3_thread_launch')).toHaveLength(1);
  });

  it('validates the exact project and provider model before creating a receipt', async () => {
    const state: FakeState = { calls: [] };
    const { spawner } = await create(state);
    await expect(spawner.spawn(t3SpawnInputSchema.parse({ ...input, projectId: 'missing' }))).rejects.toThrow('T3_PROJECT_NOT_FOUND');
    expect(state.calls.filter(call => call.name === 't3_thread_launch')).toHaveLength(0);
    await expect(spawner.spawn(t3SpawnInputSchema.parse({ ...input, requestId: 'spawn-2', model: 'missing' }))).rejects.toThrow('T3_MODEL_NOT_FOUND');
    expect(state.calls.filter(call => call.name === 't3_thread_launch')).toHaveLength(0);
    await expect(spawner.spawn(t3SpawnInputSchema.parse({ ...input, requestId: 'spawn-3', provider: 'missing' }))).rejects.toThrow('T3_PROVIDER_NOT_FOUND');
  });

  it('interrupts a launch that returns the wrong provider/model and refuses to reuse it', async () => {
    const state: FakeState = { calls: [], launch: () => ({ threadId: 'thread-wrong', status: 'running', modelSelection: { instanceId: 'claude', model: 'other' } }) };
    const { spawner } = await create(state);
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_SELECTION_MISMATCH');
    expect(state.calls.some(call => call.name === 't3_thread_interrupt')).toBe(true);
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_REJECTED');
    expect(state.calls.filter(call => call.name === 't3_thread_launch')).toHaveLength(1);
  });

  it.each([
    { projectId: 'p2', modelSelection: { instanceId: 'codex', model: 'model-1' } },
    { projectId: 'p1' },
    { modelSelection: { instanceId: 'codex', model: 'model-1' } },
  ])('does not accept an unconfirmed launch selection: %j', async details => {
    const state: FakeState = { calls: [], launch: () => ({ threadId: 'thread-wrong', status: 'running', ...details }) };
    const { spawner } = await create(state);
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_SELECTION_MISMATCH');
    expect(state.calls.some(call => call.name === 't3_thread_interrupt')).toBe(true);
  });

  it('retains uncertainty if interruption of a mismatched launch fails', async () => {
    const state: FakeState = { calls: [], launch: () => ({ threadId: 'thread-wrong', projectId: 'p2', status: 'running' }), interrupt: () => { throw new Error('network lost'); } };
    const { spawner, dir } = await create(state);
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_UNCERTAIN');
    expect(JSON.parse(await readFile(join(dir, 't3-spawns.json'), 'utf8')).receipts[0]).toMatchObject({ state: 'prepared', threadId: 'thread-wrong' });
    const restarted = await T3Spawner.create({ projectId: 'p1' }, dir, async () => fake(state));
    await expect(restarted.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_UNCERTAIN');
    expect(state.calls.filter(call => call.name === 't3_thread_launch')).toHaveLength(1);
  });

  it('does not forget confirmed request IDs when receipt capacity is exhausted', async () => {
    const state: FakeState = { calls: [] };
    const { spawner, dir } = await create(state);
    await spawner.spawn(t3SpawnInputSchema.parse(input));
    const stored = JSON.parse(await readFile(join(dir, 't3-spawns.json'), 'utf8'));
    const first = stored.receipts[0];
    stored.receipts = Array.from({ length: 500 }, (_, i) => ({ ...first, requestId: i ? `other-${i}` : first.requestId }));
    await writeFile(join(dir, 't3-spawns.json'), JSON.stringify(stored));
    const restarted = await T3Spawner.create({ projectId: 'p1' }, dir, async () => fake(state));
    await expect(restarted.spawn(t3SpawnInputSchema.parse({ ...input, requestId: 'new-request' }))).rejects.toThrow('T3_SPAWN_RECEIPT_CAPACITY');
    expect(await restarted.spawn(t3SpawnInputSchema.parse(input))).toMatchObject({ threadId: 'thread-1', replayed: true });
    expect(state.calls.filter(call => call.name === 't3_thread_launch')).toHaveLength(1);
  });

  it('validates projects beyond the presentation limit without inventing clipped IDs', async () => {
    const state: FakeState = { calls: [], projects: 201 };
    const { spawner } = await create(state);
    expect(await spawner.spawn(t3SpawnInputSchema.parse({ ...input, projectId: 'p201' }))).toMatchObject({ projectId: 'p201' });
    state.projectIds = ['x'.repeat(201)];
    expect((await spawner.projects()).projects).toEqual([]);
    await expect(spawner.spawn(t3SpawnInputSchema.parse({ ...input, requestId: 'clipped', projectId: 'x'.repeat(199) + '…' }))).rejects.toThrow('T3_PROJECT_NOT_FOUND');
  });

  it.each([{ status: 'x'.repeat(101) }, { threadId: 'x'.repeat(201) }, { runId: 'x'.repeat(201) }])('retains a readable uncertain receipt for oversized launch fields', async override => {
    const state: FakeState = { calls: [], launch: () => ({ threadId: 'thread', projectId: 'p1', status: 'running', modelSelection: { instanceId: 'codex', model: 'model-1' }, ...override }) };
    const { spawner, dir } = await create(state);
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_UNCERTAIN');
    const restarted = await T3Spawner.create({ projectId: 'p1' }, dir, async () => fake(state));
    await expect(restarted.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_UNCERTAIN');
    expect(state.calls.filter(call => call.name === 't3_thread_launch')).toHaveLength(1);
  });

  it('passes an explicit worktree base and bounds the project list', async () => {
    const state: FakeState = { calls: [], projects: 60 };
    const { spawner } = await create(state);
    expect(() => t3SpawnInputSchema.parse({ ...input, task: '   ' })).toThrow();
    const list = await spawner.projects(50);
    expect(list).toMatchObject({ total: 60, truncated: true });
    expect(list.projects).toHaveLength(50);
    expect(() => t3SpawnInputSchema.parse({ ...input, worktreeBase: '-bad ref' })).toThrow('worktree base');
    await spawner.spawn(t3SpawnInputSchema.parse({ ...input, worktreeBase: 'main' }));
    expect(state.calls.find(call => call.name === 't3_thread_launch')!.args.workspaceStrategy).toEqual({ type: 'worktree', baseRef: 'main' });
  });

  it('does not treat a missing T3 connection as a launch mutation', async () => {
    base = await mkdtemp(join(tmpdir(), 't3-spawn-'));
    const spawner = await T3Spawner.create({ projectId: 'p1' }, base, async () => { throw new Error('connection refused'); });
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_UNAVAILABLE');
  });

  it('redacts complete owner secrets before clipping T3 errors', async () => {
    base = await mkdtemp(join(tmpdir(), 't3-spawn-'));
    const secret = 'owner-value-' + 'q'.repeat(300);
    const spawner = await T3Spawner.create({ projectId: 'p1' }, base, async () => { throw new Error('Connection ' + secret); }, new Redactor([secret]));
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('[REDACTED]');
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.not.toThrow(secret.slice(0, 80));
  });

  it('drains in-flight spawns before close() resolves and rejects new spawns while draining', async () => {
    let releaseLaunch!: () => void;
    const launchGate = new Promise<void>(resolve => { releaseLaunch = resolve; });
    let launchEntered!: () => void;
    const entered = new Promise<void>(resolve => { launchEntered = resolve; });
    const state: FakeState = { calls: [] };
    base = await mkdtemp(join(tmpdir(), 't3-spawn-'));
    const spawner = await T3Spawner.create({ projectId: 'p1' }, base, async () => ({
      async call(name: string, args: Record<string, unknown>): Promise<any> {
        state.calls.push({ name, args });
        if (name === 't3_project_list') return { projects: [{ id: 'p1', title: 'Project 1' }] };
        if (name === 'orchestrator_capabilities') return { providers: [{ providerInstanceId: 'codex', canRunChildTask: true, models: [{ id: 'model-1' }] }] };
        if (name === 't3_thread_launch') { launchEntered(); await launchGate; return { threadId: 'thread-drain', projectId: 'p1', status: 'running', modelSelection: { instanceId: 'codex', model: 'model-1' } }; }
        return {};
      },
      async close() {},
    }));
    const inFlight = spawner.spawn(t3SpawnInputSchema.parse(input));
    await entered;
    let drained = false;
    const closing = spawner.close().then(() => { drained = true; });
    await expect(spawner.spawn(t3SpawnInputSchema.parse({ ...input, requestId: 'after-drain' }))).rejects.toThrow('T3_SPAWN_UNAVAILABLE');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(drained).toBe(false);
    releaseLaunch();
    await expect(inFlight).resolves.toMatchObject({ threadId: 'thread-drain' });
    await closing;
    expect(drained).toBe(true);
    expect(JSON.parse(await readFile(join(base, 't3-spawns.json'), 'utf8')).receipts[0]).toMatchObject({ state: 'complete', threadId: 'thread-drain' });
  });

  it('attempts t3_thread_interrupt on selection mismatch even if the pre-interrupt diagnostic persist fails', async () => {
    const state: FakeState = { calls: [], launch: () => ({ threadId: 'thread-wrong', projectId: 'p2', status: 'running' }) };
    const { spawner } = await create(state);
    let persistCalls = 0;
    const originalPersist = (spawner as any).persist.bind(spawner);
    (spawner as any).persist = async () => {
      persistCalls++;
      if (persistCalls === 2) throw new Error('synthetic disk error');
      return originalPersist();
    };
    await expect(spawner.spawn(t3SpawnInputSchema.parse(input))).rejects.toThrow('T3_SPAWN_SELECTION_MISMATCH');
    expect(state.calls.some(call => call.name === 't3_thread_interrupt')).toBe(true);
  });
});

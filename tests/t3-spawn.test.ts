import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { T3Spawner, t3SpawnInputSchema, type T3Connector } from '../src/bridge/t3-spawn.js';
import type { ToolCaller } from '../src/adapters/mcp.js';

interface FakeState {
  calls: { name: string; args: Record<string, unknown> }[];
  projects?: number;
  launch?: (args: Record<string, unknown>) => unknown;
}

function fake(state: FakeState): ToolCaller {
  return {
    async call<T = any>(name: string, args: Record<string, unknown>): Promise<T> {
      state.calls.push({ name, args });
      if (name === 't3_project_list') {
        const projects = Array.from({ length: state.projects ?? 2 }, (_, i) => ({ id: `p${i + 1}`, title: `Project ${i + 1}` }));
        return { projects } as T;
      }
      if (name === 'orchestrator_capabilities') {
        return { providers: [{ providerInstanceId: 'codex', displayName: 'Codex', models: [{ id: 'model-1' }], canRunChildTask: true }] } as T;
      }
      if (name === 't3_thread_launch') return (state.launch ? state.launch(args) : { threadId: 'thread-1', runId: 'run-1', status: 'starting', modelSelection: { instanceId: 'codex', model: 'model-1' } }) as T;
      if (name === 't3_thread_interrupt') return {} as T;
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
});

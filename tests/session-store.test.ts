import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '../src/bridge/session-store.js';
import { Redactor } from '../src/safety.js';
import type { SessionSnapshot } from '../src/bridge/types.js';

const roots: string[] = [];
async function stateDirectory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'bridge-session-store-'));
  roots.push(root);
  return join(root, 'state');
}
function snapshot(overrides: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    provider: 'fixture',
    model: 'fixture',
    directory: join(tmpdir(), 'project'),
    worktree: join(tmpdir(), 'worktree'),
    cwd: join(tmpdir(), 'worktree'),
    status: 'starting',
    turns: 1,
    task: 'inspect fixture',
    requestId: 'request-1',
    fingerprint: 'f'.repeat(64),
    cursor: 0,
    events: [],
    pending: [],
    ...overrides,
  };
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

describe('bridge session store', () => {
  it('creates the state layout, saves atomically and releases ownership on close', async () => {
    const directory = await stateDirectory(), redactor = new Redactor(['secret']);
    const { store } = await SessionStore.open(directory, redactor);
    const value = snapshot({ task: 'contains secret', status: 'starting' });
    await store.save(value);

    expect((await readdir(join(directory, 'sessions'))).filter(name => name.endsWith('.tmp'))).toEqual([]);
    const saved = JSON.parse(await readFile(join(directory, 'sessions', value.id + '.json'), 'utf8')) as SessionSnapshot;
    expect(saved.status).toBe('starting');
    expect(saved.task).toBe('contains [REDACTED]');
    expect(saved.createdAt).toBeDefined();
    expect(saved.updatedAt).toBeDefined();
    await store.close();
    await expect(readFile(join(directory, 'owner.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('marks live sessions interrupted and clears approvals on restart', async () => {
    const directory = await stateDirectory(), redactor = new Redactor();
    const value = snapshot({ status: 'awaiting_input', pending: [{ type: 'permission', id: 'p1', request: { command: 'ls' } }] });
    const first = await SessionStore.open(directory, redactor);
    await first.store.save(value);
    await first.store.close();

    const reopened = await SessionStore.open(directory, redactor);
    try {
      expect(reopened.snapshots).toHaveLength(1);
      expect(reopened.snapshots[0]).toMatchObject({ status: 'interrupted', pending: [] });
      expect(reopened.snapshots[0].error).toContain('Bridge restarted');
      const persisted = JSON.parse(await readFile(join(directory, 'sessions', value.id + '.json'), 'utf8')) as SessionSnapshot;
      expect(persisted.status).toBe('interrupted');
      expect(persisted.pending).toEqual([]);
    } finally { await reopened.store.close(); }
  });

  it('rejects a second owner while the first store is open', async () => {
    const directory = await stateDirectory(), redactor = new Redactor();
    const first = await SessionStore.open(directory, redactor);
    try {
      await expect(SessionStore.open(directory, redactor)).rejects.toThrow('already has a live owner');
    } finally { await first.store.close(); }
    const next = await SessionStore.open(directory, redactor);
    await next.store.close();
  });

  it('rejects malformed persisted snapshots instead of silently dropping them', async () => {
    const directory = await stateDirectory(), redactor = new Redactor();
    const { store } = await SessionStore.open(directory, redactor);
    await writeFile(join(directory, 'sessions', '11111111-1111-4111-8111-111111111111.json'), JSON.stringify({ id: 'different', events: [], pending: [] }));
    await store.close();
    await expect(SessionStore.open(directory, redactor)).rejects.toThrow('Invalid persisted bridge session');
  });
});

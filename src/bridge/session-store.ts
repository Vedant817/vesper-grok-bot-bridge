import { randomUUID } from 'node:crypto';
import {
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rmdir,
  unlink,
} from 'node:fs/promises';
import { join } from 'node:path';
import type { SessionSnapshot } from './types.js';
import type { Redactor } from '../safety.js';
import { annotatePending } from './monitoring.js';

const activeStatuses = new Set(['starting', 'running', 'awaiting_input']);

/**
 * Deep persistence/ownership module for bridge sessions.
 *
 * Callers receive snapshots and save snapshots. They do not need to know the
 * owner-file protocol, atomic-write sequence, restart recovery policy or
 * pending-request annotation.
 */
export class SessionStore {
  private closed = false;
  private constructor(
    private readonly stateDirectory: string,
    private readonly redactor: Redactor,
    private readonly ownerToken: string,
  ) {}

  static async open(
    stateDirectory: string,
    redactor: Redactor,
  ): Promise<{ store: SessionStore; snapshots: SessionSnapshot[] }> {
    await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
    const store = new SessionStore(stateDirectory, redactor, randomUUID());
    await store.acquireOwner();
    try {
      await mkdir(join(stateDirectory, 'sessions'), { recursive: true });
      await mkdir(join(stateDirectory, 'worktrees'), { recursive: true });
      const snapshots: SessionSnapshot[] = [];
      for (const name of await readdir(join(stateDirectory, 'sessions'))) {
        if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
        const snapshot = JSON.parse(
          await readFile(join(stateDirectory, 'sessions', name), 'utf8'),
        ) as SessionSnapshot;
        if (
          snapshot.id + '.json' !== name ||
          !Array.isArray(snapshot.events) ||
          !Array.isArray(snapshot.pending)
        )
          throw new Error('Invalid persisted bridge session');
        if (activeStatuses.has(snapshot.status)) {
          snapshot.status = 'interrupted';
          snapshot.pending = [];
          snapshot.error =
            'Bridge restarted; reconnect explicitly with resume. Old approval requests are invalid.';
        }
        snapshot.pending = snapshot.pending.map(annotatePending);
        if (snapshot.status === 'interrupted') await store.save(snapshot);
        snapshots.push(snapshot);
      }
      return { store, snapshots };
    } catch (error) {
      await store.close();
      throw error;
    }
  }

  async save(snapshot: SessionSnapshot): Promise<void> {
    if (this.closed) throw new Error('Session store is closed');
    const now = new Date().toISOString();
    if (snapshot.status === 'starting' && !snapshot.cursor) {
      snapshot.createdAt ??= now;
      snapshot.lastActivityAt ??= now;
    }
    snapshot.updatedAt = now;
    const target = join(this.stateDirectory, 'sessions', snapshot.id + '.json');
    const temporary = target + '.' + randomUUID() + '.tmp';
    const handle = await open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(this.redactor.json(snapshot));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, target);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const path = join(this.stateDirectory, 'owner.json');
    try {
      const owner = JSON.parse(await readFile(path, 'utf8')) as { token: string };
      if (owner.token === this.ownerToken) await unlink(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private async acquireOwner(): Promise<void> {
    const path = join(this.stateDirectory, 'owner.json');
    const guard = join(this.stateDirectory, 'owner-acquisition');
    try {
      await mkdir(guard);
    } catch {
      throw new Error('Bridge state owner acquisition already in progress');
    }
    try {
      try {
        const previous = JSON.parse(await readFile(path, 'utf8')) as { pid: number };
        let alive = true;
        try {
          process.kill(previous.pid, 0);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ESRCH') alive = false;
        }
        if (alive) throw new Error('Bridge state directory already has a live owner');
        await unlink(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      const handle = await open(path, 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, token: this.ownerToken }));
      } finally {
        await handle.close();
      }
    } finally {
      await rmdir(guard);
    }
  }
}

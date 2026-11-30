import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

async function fixture(file: string, source: string) {
  const root = await mkdtemp(join(tmpdir(), 'bridge-architecture-test-')); roots.push(root);
  await mkdir(join(root, 'src'));
  await mkdir(join(root, 'tests'));
  const modules = [
    ['core-contracts', 'core'], ['runtime-evidence', 'evidence'], ['host-payload', 'payload'],
  ].map(([id, name]) => ({ id, paths: [`src/${name}.ts`], public: [`src/${name}.ts`], allowed_dependencies: [id] }));
  await writeFile(join(root, 'MODULES.yaml'), JSON.stringify({ version: 1, modules }));
  await writeFile(join(root, 'UPSTREAM.yaml'), JSON.stringify({ version: 1, integrations: [] }));
  for (const name of ['core', 'evidence', 'payload']) await writeFile(join(root, 'src', `${name}.ts`), 'export const value = 1;\n');
  await writeFile(join(root, 'tests', 'fixture.ts'), 'export const value = 1;\n');
  await writeFile(join(root, file), source);
  return spawnSync(process.execPath, [resolve('scripts/check-architecture.mjs')], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000 });
}

it('accepts runtime evidence imports from core', async () => {
  const result = await fixture('src/evidence.ts', "import { value } from './core.js';\n");
  expect(result.status, result.stderr).toBe(0);
});

it('rejects runtime evidence imports from an application module', async () => {
  const result = await fixture('src/evidence.ts', "import { value } from './payload.js';\n");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Runtime evidence boundary violated');
});

it('rejects source imports outside src before discarding non-source graph targets', async () => {
  const result = await fixture('src/core.ts', "import { value } from '../tests/fixture.js';\n");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Source imports non-source path');
});

it('rejects dynamic application imports from core', async () => {
  const result = await fixture('src/core.ts', "const payload = import('./payload.js');\n");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Core boundary violated');
});

it('rejects side-effect application imports from core', async () => {
  const result = await fixture('src/core.ts', "import './payload.js';\n");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Core boundary violated');
});

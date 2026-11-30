#!/usr/bin/env node
/**
 * Repository architecture checks.
 *
 * This intentionally uses a small, auditable import scan instead of a large
 * dependency-analysis dependency. It enforces the boundaries that are stable
 * today; MODULES.yaml remains the ownership registry and review guide.
 */
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parse } from 'yaml';
import ts from 'typescript';

const root = resolve('.');
const srcRoot = join(root, 'src');
const failures = [];

async function filesUnder(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await filesUnder(path));
    else if (entry.isFile() && entry.name.endsWith('.ts')) found.push(path);
  }
  return found;
}

const files = (await filesUnder(srcRoot)).sort();
const relativeFile = file => relative(root, file).split(sep).join('/');

let modules;
let upstream;
try {
  modules = parse(await readFile(join(root, 'MODULES.yaml'), 'utf8'));
  upstream = parse(await readFile(join(root, 'UPSTREAM.yaml'), 'utf8'));
} catch (error) {
  console.error(`Architecture registry parse failed: ${error.message}`);
  process.exit(1);
}

if (!modules || modules.version !== 1 || !Array.isArray(modules.modules)) failures.push('MODULES.yaml must declare version: 1 and a modules array');
if (!upstream || upstream.version !== 1 || !Array.isArray(upstream.integrations)) failures.push('UPSTREAM.yaml must declare version: 1 and an integrations array');

const moduleIds = new Set();
const moduleByPath = new Map();
const globMatch = (pattern, file) => pattern.endsWith('/**') ? file.startsWith(pattern.slice(0, -2)) : pattern === file;
for (const module of modules?.modules ?? []) {
  if (!module.id || moduleIds.has(module.id)) failures.push(`MODULES.yaml has a missing or duplicate module id: ${module.id}`);
  moduleIds.add(module.id);
  if (!Array.isArray(module.paths) || !module.paths.length) failures.push(`Module ${module.id} has no paths`);
  for (const path of module.paths ?? []) {
    for (const file of files) {
      if (!globMatch(path, relativeFile(file))) continue;
      if (moduleByPath.has(relativeFile(file))) failures.push(`${relativeFile(file)} is claimed by both ${moduleByPath.get(relativeFile(file))} and ${module.id}`);
      else moduleByPath.set(relativeFile(file), module.id);
    }
  }
  for (const publicPath of module.public ?? []) {
    if (!files.some(file => globMatch(publicPath, relativeFile(file)))) failures.push(`Module ${module.id} declares missing public path ${publicPath}`);
  }
}
for (const module of modules?.modules ?? []) {
  for (const dependency of module.allowed_dependencies ?? []) {
    if (dependency !== 'all' && !moduleIds.has(dependency)) failures.push(`Module ${module.id} allows unknown dependency ${dependency}`);
  }
}
for (const file of files) {
  if (!moduleByPath.has(relativeFile(file))) failures.push(`${relativeFile(file)} is not claimed by any module`);
}

for (const integration of upstream?.integrations ?? []) {
  if (!integration.id) failures.push('UPSTREAM.yaml integration is missing id');
  if (!integration.integration_type) failures.push(`UPSTREAM integration ${integration.id} is missing integration_type`);
  for (const file of integration.local?.files ?? []) {
    if (!file.endsWith('/') && !files.some(candidate => relativeFile(candidate) === file) && !(await readdir(join(root, file)).catch(() => undefined))) {
      failures.push(`UPSTREAM integration ${integration.id} declares missing local file or directory ${file}`);
    }
  }
}

const graph = new Map(files.map(file => [relativeFile(file), new Set()]));
for (const file of files) {
  const source = await readFile(file, 'utf8');
  const imports = [];
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) imports.push(node.arguments[0].text);
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) imports.push(node.argument.literal.text);
    ts.forEachChild(node, visit);
  }
  visit(syntax);
  for (const specifier of imports) {
    if (!specifier.startsWith('.')) continue;
    const target = resolve(dirname(file), specifier).replace(/\.js$/, '.ts');
    const targetPath = relativeFile(target);
    if (!targetPath.startsWith('src/')) {
      failures.push(`Source imports non-source path: ${relativeFile(file)} -> ${targetPath}`);
      continue;
    }
    if (!files.includes(target)) continue;
    graph.get(relativeFile(file)).add(targetPath);
  }
}

const edges = [...graph.values()].reduce((total, dependencies) => total + dependencies.size, 0);
const moduleOf = file => moduleByPath.get(file);

// 1. No import cycles.
let index = 0;
const stack = [];
const onStack = new Set();
const indices = new Map();
const low = new Map();
const cycles = [];
function strongConnect(vertex) {
  indices.set(vertex, index);
  low.set(vertex, index);
  index++;
  stack.push(vertex);
  onStack.add(vertex);
  for (const dependency of graph.get(vertex) ?? []) {
    if (!indices.has(dependency)) {
      strongConnect(dependency);
      low.set(vertex, Math.min(low.get(vertex), low.get(dependency)));
    } else if (onStack.has(dependency)) {
      low.set(vertex, Math.min(low.get(vertex), indices.get(dependency)));
    }
  }
  if (low.get(vertex) === indices.get(vertex)) {
    const component = [];
    let current;
    do { current = stack.pop(); onStack.delete(current); component.push(current); } while (current !== vertex);
    if (component.length > 1) cycles.push(component.sort());
  }
}
for (const file of graph.keys()) if (!indices.has(file)) strongConnect(file);
for (const cycle of cycles) failures.push(`Import cycle: ${cycle.join(' -> ')}`);

// 2. Entrypoint is never imported by source.
for (const [file, dependencies] of graph) {
  if (dependencies.has('src/index.ts')) failures.push(`src/index.ts is imported by ${file}; keep the executable entrypoint at the edge`);
}

// 3. Core and provider adapters must not depend on application layers.
const adapterModule = 'provider-adapters';
for (const [file, dependencies] of graph) {
  const owner = moduleOf(file);
  for (const dependency of dependencies) {
    const target = moduleOf(dependency);
    if (owner === 'core-contracts' && target !== 'core-contracts') failures.push(`Core boundary violated: ${file} -> ${dependency} (${target})`);
    if (owner === 'runtime-evidence' && !['core-contracts', 'runtime-evidence'].includes(target)) failures.push(`Runtime evidence boundary violated: ${file} -> ${dependency} (${target})`);
    if (owner === adapterModule && !['core-contracts', adapterModule].includes(target)) failures.push(`Adapter boundary violated: ${file} -> ${dependency} (${target})`);
  }
}

// 4. Bridge and MCP transport code must not depend on managed installation or remote ingress.
for (const [file, dependencies] of graph) {
  if (!['bridge-core', 'mcp-protocol'].includes(moduleOf(file))) continue;
  for (const dependency of dependencies) {
    if (['managed-runtime', 'remote-access', 'cli-entrypoints'].includes(moduleOf(dependency))) failures.push(`Bridge/MCP boundary violated: ${file} -> ${dependency}`);
  }
}

const moduleCounts = new Map();
for (const module of modules?.modules ?? []) moduleCounts.set(module.id, 0);
for (const module of moduleByPath.values()) moduleCounts.set(module, (moduleCounts.get(module) ?? 0) + 1);
console.log(`Architecture check: ${files.length} source files, ${edges} relative edges, ${modules?.modules?.length ?? 0} modules, ${moduleByPath.size} owned files, ${cycles.length} cycles.`);
for (const [module, count] of [...moduleCounts].sort()) console.log(`  ${module.padEnd(20)} ${String(count).padStart(2)} files`);
if (failures.length) {
  console.error('\nArchitecture violations:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('Architecture check passed.');

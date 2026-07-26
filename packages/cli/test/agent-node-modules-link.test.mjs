/**
 * Testes do helper de provisão de node_modules em worktree (Fix B).
 * Parte pura (planNodeModulesLinks) com literais; parte impura (discover/apply/
 * provision) com dirs temporários reais. Best-effort: nunca lança.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  planNodeModulesLinks,
  discoverNodeModulesDirs,
  applyNodeModulesLinks,
  provisionNodeModules,
  readWorkspaceGlobs,
  expandWorkspaceGlob,
} from '../src/agent/lib/node-modules-link.mjs';
import { unlinkNodeModulesLinks } from '../src/agent/lib/worktree.mjs';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const mkNm = (root, rel) => fs.mkdirSync(path.join(root, rel, 'node_modules'), { recursive: true });
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });

// ─── planNodeModulesLinks (pura) ─────────────────────────────────────────────
test('plan: linka os do main que a worktree não tem', () => {
  assert.deepEqual(planNodeModulesLinks(['', 'app'], []), ['', 'app']);
});
test('plan: pula os que a worktree já tem (array e Set)', () => {
  assert.deepEqual(planNodeModulesLinks(['', 'app'], ['app']), ['']);
  assert.deepEqual(planNodeModulesLinks(['', 'app'], new Set(['', 'app'])), []);
});
test('plan: dedup preservando ordem', () => {
  assert.deepEqual(planNodeModulesLinks(['app', 'app', ''], []), ['app', '']);
});

// ─── discoverNodeModulesDirs (impura) ────────────────────────────────────────
test('discover: acha raiz + subdir de 1º nível; ignora dotdirs/worktrees/docs', () => {
  const root = tmp('nm-disc-');
  try {
    mkNm(root, '');
    mkNm(root, 'app');
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true }); // sem node_modules
    mkNm(root, '.hidden'); // dotdir — ignorado
    mkNm(root, 'worktrees'); // ignorado por nome
    assert.deepEqual(discoverNodeModulesDirs(root).sort(), ['', 'app']);
  } finally { rm(root); }
});

test('discover: alcança pacote pnpm 2 níveis abaixo via pnpm-workspace.yaml', () => {
  const root = tmp('nm-disc-ws-');
  try {
    fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n", 'utf8');
    mkNm(root, 'packages/cli');
    mkNm(root, 'packages/web');
    fs.mkdirSync(path.join(root, 'packages', 'sem-deps'), { recursive: true }); // sem node_modules
    assert.deepEqual(discoverNodeModulesDirs(root).sort(), ['packages/cli', 'packages/web']);
  } finally { rm(root); }
});

test('discover: sem pnpm-workspace.yaml continua só raiz + 1º nível (sem regressão)', () => {
  const root = tmp('nm-disc-nows-');
  try {
    mkNm(root, '');
    mkNm(root, 'app');
    assert.deepEqual(discoverNodeModulesDirs(root).sort(), ['', 'app']);
  } finally { rm(root); }
});

test('readWorkspaceGlobs: le packages: do pnpm-workspace.yaml; ausente -> []', () => {
  const root = tmp('nm-globs-');
  try {
    assert.deepEqual(readWorkspaceGlobs(root), []);
    fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n  - 'apps/*'\n", 'utf8');
    assert.deepEqual(readWorkspaceGlobs(root), ['packages/*', 'apps/*']);
  } finally { rm(root); }
});

test('expandWorkspaceGlob: expande prefixo/* nos subdirs reais; ignora glob fora do padrao', () => {
  const root = tmp('nm-expand-');
  try {
    fs.mkdirSync(path.join(root, 'packages', 'cli'), { recursive: true });
    fs.mkdirSync(path.join(root, 'packages', 'web'), { recursive: true });
    assert.deepEqual(expandWorkspaceGlob(root, 'packages/*').sort(), ['packages/cli', 'packages/web']);
    assert.deepEqual(expandWorkspaceGlob(root, 'packages/**'), []);
  } finally { rm(root); }
});

// ─── provisionNodeModules (fachada, e2e) ─────────────────────────────────────
test('provision: cria link que ALCANÇA o node_modules do main', () => {
  const main = tmp('nm-main-');
  const wt = tmp('nm-wt-');
  try {
    fs.mkdirSync(path.join(main, 'app', 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(main, 'app', 'node_modules', 'marker.txt'), 'ok', 'utf8');
    fs.mkdirSync(path.join(wt, 'app'), { recursive: true }); // worktree tem app/ mas não node_modules
    const r = provisionNodeModules(main, wt);
    assert.deepEqual(r.failed, []);
    assert.ok(r.linked.includes('app'));
    assert.equal(fs.readFileSync(path.join(wt, 'app', 'node_modules', 'marker.txt'), 'utf8'), 'ok');
  } finally { rm(main); rm(wt); }
});

test('provision: idempotente — 2ª chamada não linka de novo, não falha', () => {
  const main = tmp('nm-main2-');
  const wt = tmp('nm-wt2-');
  try {
    mkNm(main, '');
    provisionNodeModules(main, wt);
    const r2 = provisionNodeModules(main, wt);
    assert.deepEqual(r2.linked, []);
    assert.deepEqual(r2.failed, []);
  } finally { rm(main); rm(wt); }
});

// ─── applyNodeModulesLinks (best-effort) ─────────────────────────────────────
test('apply: rels vazio = tudo vazio, sem tocar em fs', () => {
  assert.deepEqual(applyNodeModulesLinks('/x', '/y', []), { linked: [], skipped: [], failed: [] });
});
test('apply: pula (skipped) se a worktree já tem node_modules real', () => {
  const main = tmp('nm-main3-');
  const wt = tmp('nm-wt3-');
  try {
    mkNm(main, '');
    mkNm(wt, ''); // worktree já tem node_modules real
    const r = applyNodeModulesLinks(main, wt, ['']);
    assert.deepEqual(r.linked, []);
    assert.ok(r.skipped.includes(''));
    assert.deepEqual(r.failed, []);
  } finally { rm(main); rm(wt); }
});

// ─── unlinkNodeModulesLinks (data-loss guard do teardown) ────────────────────
// Propriedade crítica: remove só o VÍNCULO (junction/symlink), NUNCA o alvo — é
// o que impede o `git worktree remove` de apagar o node_modules do dir principal.
test('unlink: remove o vínculo e PRESERVA o alvo (node_modules do main)', () => {
  const main = tmp('nm-unmain-');
  const wt = tmp('nm-unwt-');
  try {
    fs.mkdirSync(path.join(main, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(main, 'node_modules', 'marker.txt'), 'ok', 'utf8');
    const r = provisionNodeModules(main, wt); // cria o junction/symlink real
    assert.ok(r.linked.includes(''));
    assert.ok(fs.existsSync(path.join(wt, 'node_modules', 'marker.txt')), 'sanity: link alcança o alvo');

    const unlinked = unlinkNodeModulesLinks(wt);
    assert.deepEqual(unlinked, ['']);
    assert.ok(!fs.existsSync(path.join(wt, 'node_modules')), 'o vínculo foi removido');
    // CRÍTICO: o alvo (node_modules do main) sobrevive
    assert.equal(fs.readFileSync(path.join(main, 'node_modules', 'marker.txt'), 'utf8'), 'ok');
  } finally { rm(main); rm(wt); }
});

test('unlink: NÃO toca num node_modules REAL da worktree (não-symlink)', () => {
  const wt = tmp('nm-unreal-');
  try {
    fs.mkdirSync(path.join(wt, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(wt, 'node_modules', 'real.txt'), 'x', 'utf8');
    const unlinked = unlinkNodeModulesLinks(wt);
    assert.deepEqual(unlinked, []);
    assert.ok(fs.existsSync(path.join(wt, 'node_modules', 'real.txt')), 'node_modules real preservado');
  } finally { rm(wt); }
});

test('unlink: path inexistente → [] sem lançar', () => {
  assert.deepEqual(unlinkNodeModulesLinks(path.join(os.tmpdir(), 'prismanage-teardown-nao-existe')), []);
});

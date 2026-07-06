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
} from '../src/agent/lib/node-modules-link.mjs';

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

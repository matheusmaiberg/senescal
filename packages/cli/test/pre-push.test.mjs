/**
 * test/pre-push.test.mjs — Testes do plugin github check pre-push (#180).
 *
 * Foco:
 *   - `runCheck`: subprocesso com exit 0 → ok=true; exit N → ok=false;
 *     comando inexistente → ok=false com error; timeout → ok=false com signal.
 *   - `runAllChecks`: retorna 3 resultados em paralelo.
 *   - `plugin.run`: bypass via SKIP_PRE_PUSH=1 (não roda subprocessos).
 *
 * Evitamos rodar `pnpm ...` de verdade nos testes (lento, frágil). Em vez disso,
 * usamos `node -e "..."` como subprocesso — exercita spawn + stdout + exit code
 * sem depender do pnpm estar disponível ou de codebase real.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  runCheck, runAllChecks, planChecks, isPrismanageMonorepo,
} from '../src/github/check/pre-push.mjs';
import plugin from '../src/github/check/pre-push.mjs';

function tmpRepo(pkg) {
  const root = fsSync.mkdtempSync(nodePath.join(os.tmpdir(), 'pre-push-'));
  if (pkg !== undefined) {
    fsSync.writeFileSync(nodePath.join(root, 'package.json'), JSON.stringify(pkg));
  }
  return root;
}

// ─── runCheck (unit) ─────────────────────────────────────────────────────────

test('runCheck: exit 0 → ok=true, status=0', async () => {
  const r = await runCheck('ok', 'node', ['-e', 'process.exit(0)'], process.cwd());
  assert.equal(r.name, 'ok');
  assert.equal(r.ok, true);
  assert.equal(r.status, 0);
  assert.equal(r.signal, null);
  assert.equal(r.error, undefined);
  assert.ok(Number(r.elapsed) >= 0);
});

test('runCheck: exit != 0 → ok=false com status propagado', async () => {
  const r = await runCheck('fail', 'node', ['-e', 'process.exit(7)'], process.cwd());
  assert.equal(r.ok, false);
  assert.equal(r.status, 7);
});

test('runCheck: captura stdout + stderr (truncados a 500 chars)', async () => {
  const r = await runCheck(
    'out',
    'node',
    ['-e', 'process.stdout.write("hello"); process.stderr.write("err"); process.exit(0)'],
    process.cwd(),
  );
  assert.equal(r.ok, true);
  assert.match(r.stdout, /hello/);
  assert.match(r.stderr, /err/);
});

test('runCheck: comando inexistente → ok=false com error', async () => {
  const r = await runCheck(
    'missing',
    'binario-que-nao-existe-abc123',
    [],
    process.cwd(),
  );
  assert.equal(r.ok, false);
  assert.ok(r.error, 'esperava error preenchido');
});

test('runCheck: timeout curto mata subprocesso e retorna ok=false com signal', async () => {
  // Subprocesso que dorme por 10s; timeout injetado de 100ms deve matá-lo antes.
  const start = Date.now();
  const r = await runCheck(
    'slow',
    'node',
    ['-e', 'setTimeout(() => { process.exit(0) }, 10000)'],
    process.cwd(),
    100, // timeoutMs injetado — força kill em 100ms
  );
  const elapsed = Date.now() - start;
  assert.equal(r.ok, false, 'timeout → ok=false');
  assert.equal(r.signal, 'SIGTERM', 'timeout → SIGTERM');
  assert.equal(r.error, 'timeout');
  assert.ok(elapsed < 5000, `esperava <5s, levou ${elapsed}ms`);
});

// ─── isPrismanageMonorepo / planChecks (Cluster 2: repo errado) ──────────────

test('isPrismanageMonorepo: true só quando package.json#name === "prismanage-monorepo"', () => {
  assert.equal(isPrismanageMonorepo(tmpRepo({ name: 'prismanage-monorepo' })), true);
  assert.equal(isPrismanageMonorepo(tmpRepo({ name: 'abaline.com.br' })), false);
  assert.equal(isPrismanageMonorepo(tmpRepo(undefined)), false, 'sem package.json → false, fail-safe');
});

test('planChecks: monorepo prismanage.ai usa o pipeline fixo de workspaces (comportamento histórico)', () => {
  const plan = planChecks('/qualquer/coisa', { monorepo: true });
  assert.deepEqual(plan.map((c) => c[0]), ['lint', 'test', 'tsc (vscode)']);
  assert.deepEqual(plan[0], ['lint', 'pnpm', ['--filter', 'prismanage', 'lint']]);
  assert.deepEqual(plan[2], ['tsc (vscode)', 'pnpm', ['--filter', 'vscode', 'exec', 'tsc', '--noEmit']]);
});

test('planChecks: repo consumidor sem lint/test/tsconfig → plano vazio (nunca hardcoda --filter)', () => {
  const root = tmpRepo({ name: 'abaline.com.br', scripts: {} });
  assert.deepEqual(planChecks(root), []);
});

test('planChecks: repo consumidor com só "lint" no package.json → 1 check, sem --filter', () => {
  const root = tmpRepo({ name: 'abaline.com.br', scripts: { lint: 'eslint .' } });
  const plan = planChecks(root);
  assert.deepEqual(plan, [['lint', 'pnpm', ['run', 'lint']]]);
});

test('planChecks: repo consumidor com lint+test+tsconfig.json → 3 checks derivados do repo atual', () => {
  const root = tmpRepo({ name: 'abaline.com.br', scripts: { lint: 'eslint .', test: 'vitest' } });
  fsSync.writeFileSync(nodePath.join(root, 'tsconfig.json'), '{}');
  const plan = planChecks(root);
  assert.deepEqual(plan.map((c) => c[0]), ['lint', 'test', 'tsc']);
  assert.deepEqual(plan[1], ['test', 'pnpm', ['run', 'test']]);
  assert.deepEqual(plan[2], ['tsc', 'pnpm', ['exec', 'tsc', '--noEmit']]);
});

// ─── runAllChecks (integração fraca) ─────────────────────────────────────────

test('runAllChecks: no monorepo prismanage.ai retorna array com 3 resultados', async () => {
  // Não rodamos os checks reais (pnpm indisponível em CI). Força monorepo:true
  // pra exercitar o pipeline fixo histórico independente do cwd real do teste
  // (que roda dentro de packages/cli, um repo "consumidor" do ponto de vista
  // da detecção estrutural — ver planChecks).
  const results = await runAllChecks(process.cwd(), { monorepo: true });
  assert.ok(Array.isArray(results), 'runAllChecks retorna array');
  assert.equal(results.length, 3, 'são 3 checks (lint, test, tsc)');
  for (const r of results) {
    assert.ok('name' in r, 'cada resultado tem name');
    assert.ok('ok' in r, 'cada resultado tem ok');
    assert.ok('elapsed' in r, 'cada resultado tem elapsed');
  }
  assert.deepEqual(results.map((r) => r.name), ['lint', 'test', 'tsc (vscode)']);
});

test('runAllChecks: repo consumidor sem lint/test/tsconfig retorna array vazio (sem spawn nenhum)', async () => {
  const root = tmpRepo({ name: 'abaline.com.br', scripts: {} });
  const results = await runAllChecks(root);
  assert.deepEqual(results, []);
});

// ─── plugin.run (bypass) ─────────────────────────────────────────────────────

test('plugin.run: SKIP_PRE_PUSH=1 retorna ok=true sem rodar subprocessos', async () => {
  const original = process.env.SKIP_PRE_PUSH;
  process.env.SKIP_PRE_PUSH = '1';
  try {
    const r = await plugin.run({ paths: { root: process.cwd() } });
    assert.equal(r.ok, true);
    assert.match(r.message, /bypassed/);
  } finally {
    if (original === undefined) delete process.env.SKIP_PRE_PUSH;
    else process.env.SKIP_PRE_PUSH = original;
  }
});

test('plugin: metadata mínima (name, when, severity)', () => {
  assert.equal(plugin.default?.name ?? plugin.name, 'github-check-pre-push');
  const when = plugin.default?.when ?? plugin.when;
  assert.ok(Array.isArray(when) && when.includes('pre-push'), 'when deve incluir pre-push');
  const severity = plugin.default?.severity ?? plugin.severity;
  assert.equal(severity, 'error', 'severity=error (fail-closed)');
});

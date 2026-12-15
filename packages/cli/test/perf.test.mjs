/**
 * Testes de performance regressivos do senescal.
 *
 * Mede os comandos mais usados e falha se ultrapassarem thresholds.
 * Os thresholds são intencionalmente generosos para não quebrar em
 * máquinas lentas ou com rede instável; o objetivo é detectar regressões
 * grandes (ex.: discoverAll voltando a importar todos os plugins).
 *
 * Rodar: npm test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
// __filename = packages/cli/test/perf.test.mjs → sobe 2 = packages/cli (raiz do pacote).
const ROOT_DIR = nodePath.resolve(__filename, '..', '..');
const SENESCAL = nodePath.join(ROOT_DIR, 'bin', 'senescal.mjs');

const THRESHOLDS = {
  list: 15000,   // ms — generoso p/ tolerar carga (sob N agentes paralelos fez ~9s); ainda pega regressão real (ex.: discoverAll reimportando todos os plugins)
  status: 12000, // ms — depende de git + manifesto + milestone ativo (rede); 2026-12-15: estourou a 8159ms sob carga paralela (falha registrada) — 12000 mantém folga sobre esse pior caso sem perder regressão grande (warm local medido ~1.3s)
  context: 30000, // ms — depende de chamadas GitHub (rede)
};

function run(args) {
  const start = Date.now();
  const result = spawnSync(process.execPath, [SENESCAL, ...args], {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: ROOT_DIR,
  });
  const duration = Date.now() - start;
  return { duration, status: result.status, stderr: result.stderr, stdout: result.stdout };
}

// Warm-up: a 1ª invocação (cold-start: imports/JIT/cache do SO) é descartada; só a 2ª conta.
function runWarm(args) {
  run(args);
  return run(args);
}

test(`perf: senescal list completa em < ${THRESHOLDS.list}ms`, () => {
  const { duration, status, stderr } = runWarm(['list']);
  assert.equal(status, 0, `list falhou: ${stderr}`);
  assert.ok(
    duration < THRESHOLDS.list,
    `list demorou ${duration}ms (threshold: ${THRESHOLDS.list}ms)`,
  );
});

test(`perf: senescal status completa em < ${THRESHOLDS.status}ms`, () => {
  const { duration, status, stderr } = runWarm(['status', '--json']);
  assert.equal(status, 0, `status falhou: ${stderr}`);
  assert.ok(
    duration < THRESHOLDS.status,
    `status demorou ${duration}ms (threshold: ${THRESHOLDS.status}ms)`,
  );
});

// context: single-shot sem warm-up — warm-up dobraria as chamadas externas de rede.
test(`perf: senescal github check context completa em < ${THRESHOLDS.context}ms`, () => {
  const { duration, status, stderr } = run(['github', 'check', 'context', '--json']);
  assert.equal(status, 0, `github check context falhou: ${stderr}`);
  assert.ok(
    duration < THRESHOLDS.context,
    `github check context demorou ${duration}ms (threshold: ${THRESHOLDS.context}ms)`,
  );
});

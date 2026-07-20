/**
 * test/sync-done-checks.test.mjs — Classificação de CI + override --admin (#187)
 *
 * BUG (verificado, dois lados do MESMO buraco):
 *   1. Actions desligado (infra/billing) deixa o check preso em PENDING →
 *      `sync done` travava ETERNO; o agente caía para `gh pr merge --admin` cru.
 *   2. Rollup VAZIO ([]) passava por validatePR e o PR mergeava sem NENHUM sinal
 *      de CI — "sem check" não é "aprovado".
 *
 * FIX: classifyChecks separa green/failed/pending/unavailable/no-signal;
 * validatePR degrada unavailable e no-signal para override EXPLÍCITO (--admin),
 * sem afrouxar failed/pending-normal nem o gate de docs verde.
 *
 * Puro — sem rede.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { classifyChecks, validatePR } from '../src/github/sync/done.mjs';

// ─── classifyChecks (o gate: green, failed, pending, unavailable, no-signal) ──

test('classifyChecks: rollup vazio → no-signal (nunca tratado como aprovado)', () => {
  assert.deepEqual(classifyChecks([]), { state: 'no-signal', offenders: [] });
});

test('classifyChecks: todos verdes (SUCCESS/NEUTRAL/SKIPPED/state SUCCESS) → green', () => {
  const r = classifyChecks([
    { name: 'ci', conclusion: 'SUCCESS' },
    { context: 'lint', state: 'SUCCESS' },
    { name: 'skip', conclusion: 'SKIPPED' },
  ]);
  assert.equal(r.state, 'green');
  assert.deepEqual(r.offenders, []);
});

test('classifyChecks: qualquer FAILURE → failed (precede unavailable/pending)', () => {
  const r = classifyChecks([
    { name: 'ci', conclusion: 'SUCCESS' },
    { name: 'tests', conclusion: 'FAILURE' },
    { name: 'infra', conclusion: 'STARTUP_FAILURE' },
    { name: 'build', status: 'IN_PROGRESS' },
  ]);
  assert.equal(r.state, 'failed');
  assert.deepEqual(r.offenders, ['tests']);
});

test('classifyChecks: pending normal (QUEUED/IN_PROGRESS/state PENDING) → pending', () => {
  const r = classifyChecks([
    { name: 'ci', conclusion: 'SUCCESS' },
    { name: 'build', status: 'IN_PROGRESS' },
    { context: 'coverage', state: 'PENDING' },
  ]);
  assert.equal(r.state, 'pending');
  assert.deepEqual(r.offenders.sort(), ['build', 'coverage']);
});

test('classifyChecks: infra/billing (STARTUP_FAILURE/ACTION_REQUIRED/state ERROR) sem failure → unavailable', () => {
  assert.equal(classifyChecks([{ name: 'a', conclusion: 'STARTUP_FAILURE' }]).state, 'unavailable');
  assert.equal(classifyChecks([{ name: 'b', conclusion: 'ACTION_REQUIRED' }]).state, 'unavailable');
  assert.equal(classifyChecks([{ context: 'c', state: 'ERROR' }]).state, 'unavailable');
});

test('classifyChecks: unavailable precede pending (infra down deixa os outros presos)', () => {
  const r = classifyChecks([
    { name: 'infra', conclusion: 'STARTUP_FAILURE' },
    { name: 'wait', status: 'QUEUED' },
  ]);
  assert.equal(r.state, 'unavailable');
  assert.deepEqual(r.offenders, ['infra']);
});

test('classifyChecks: não-array lança (assert)', () => {
  assert.throws(() => classifyChecks(null), /deve ser array/);
  assert.throws(() => classifyChecks(undefined), /deve ser array/);
});

// ─── validatePR × --admin ─────────────────────────────────────────────────────

const pr = { number: 77 };
const open = (rollup) => ({ state: 'OPEN', mergeable: 'MERGEABLE', statusCheckRollup: rollup });

test('validatePR: rollup vazio SEM --admin → bloqueia (no-signal exige --admin)', () => {
  const r = validatePR(pr, open([]));
  assert.equal(r.ok, false);
  assert.match(r.message, /rollup vazio|sem check/i);
  assert.match(r.fix_hint, /--admin/);
});

test('validatePR: rollup vazio COM --admin → ok + admin:true', () => {
  const r = validatePR(pr, open([]), { admin: true });
  assert.equal(r.ok, true);
  assert.equal(r.action, 'merge');
  assert.equal(r.admin, true);
});

test('validatePR: CI indisponível (infra) SEM --admin → bloqueia com dica --admin (não trava eterno)', () => {
  const r = validatePR(pr, open([{ name: 'ci', conclusion: 'STARTUP_FAILURE' }]));
  assert.equal(r.ok, false);
  assert.match(r.message, /indispon[íi]vel/i);
  assert.match(r.fix_hint, /--admin/);
});

test('validatePR: CI indisponível COM --admin → ok + admin:true', () => {
  const r = validatePR(pr, open([{ name: 'ci', conclusion: 'STARTUP_FAILURE' }]), { admin: true });
  assert.equal(r.ok, true);
  assert.equal(r.admin, true);
});

test('validatePR: --admin NÃO afrouxa checks que FALHARAM de verdade', () => {
  const r = validatePR(pr, open([{ name: 'tests', conclusion: 'FAILURE' }]), { admin: true });
  assert.equal(r.ok, false);
  assert.match(r.message, /falhando/);
});

test('validatePR: --admin NÃO afrouxa pending-normal (espera, não força)', () => {
  const r = validatePR(pr, open([{ name: 'build', status: 'IN_PROGRESS' }]), { admin: true });
  assert.equal(r.ok, false);
  assert.match(r.message, /aguardando/);
});

test('validatePR: green segue mergeando sem admin (compat — sem campo admin)', () => {
  const r = validatePR(pr, open([{ name: 'ci', conclusion: 'SUCCESS' }]));
  assert.deepEqual(r, { ok: true, action: 'merge' });
});

test('validatePR: gate de docs verde NÃO é afrouxado por --admin (docs FAILURE bloqueia)', () => {
  const r = validatePR(pr, open([{ name: 'docs-gate', conclusion: 'FAILURE' }]), { admin: true });
  assert.equal(r.ok, false);
  assert.match(r.message, /docs/i);
});

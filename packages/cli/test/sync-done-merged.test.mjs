/**
 * Testes do validatePR (sync/done.mjs) — CASO 4 (aceita PR MERGED).
 * Rodar: node --test packages/cli/test/sync-done-merged.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { validatePR } from '../src/github/sync/done.mjs';

const pr = { number: 42 };

test('validatePR: OPEN mergeable + checks verdes → merge', () => {
  const r = validatePR(pr, {
    state: 'OPEN',
    mergeable: 'MERGEABLE',
    reviewDecision: 'APPROVED',
    statusCheckRollup: [{ name: 'ci', conclusion: 'SUCCESS' }],
  });
  assert.deepEqual(r, { ok: true, action: 'merge' });
});

test('validatePR: OPEN com conflito → rejeita', () => {
  const r = validatePR(pr, { state: 'OPEN', mergeable: 'CONFLICTING', statusCheckRollup: [] });
  assert.equal(r.ok, false);
  assert.match(r.message, /conflitos de merge/);
});

test('validatePR: OPEN com check falhando → rejeita', () => {
  const r = validatePR(pr, {
    state: 'OPEN',
    mergeable: 'MERGEABLE',
    statusCheckRollup: [{ name: 'ci', conclusion: 'FAILURE' }],
  });
  assert.equal(r.ok, false);
  assert.match(r.message, /checks falhando/);
});

test('validatePR: OPEN com check pendente → rejeita', () => {
  const r = validatePR(pr, {
    state: 'OPEN',
    mergeable: 'MERGEABLE',
    statusCheckRollup: [{ name: 'ci', state: 'PENDING' }],
  });
  assert.equal(r.ok, false);
  assert.match(r.message, /aguardando checks/);
});

test('validatePR: MERGED → reconcile', () => {
  const r = validatePR(pr, { state: 'MERGED', statusCheckRollup: [] });
  assert.deepEqual(r, { ok: true, action: 'reconcile' });
});

test('validatePR: MERGED ignora checks falhando (já mergeado)', () => {
  const r = validatePR(pr, {
    state: 'MERGED',
    statusCheckRollup: [{ name: 'ci', conclusion: 'FAILURE' }],
  });
  assert.equal(r.ok, true);
  assert.equal(r.action, 'reconcile');
});

test('validatePR: CLOSED → não processável', () => {
  const r = validatePR(pr, { state: 'CLOSED', statusCheckRollup: [] });
  assert.equal(r.ok, false);
  assert.match(r.message, /não processável/);
});

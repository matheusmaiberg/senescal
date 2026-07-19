/**
 * test/issue-ref.test.mjs — lib/issue-ref.mjs (fonte única de parsing de
 * referência numérica de issue — fix-1 da #175, review c1 E2a).
 *
 * Funções puras, sem I/O — testes diretos de contrato.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseIssueNumber, requireIssueNumber, canonicalIssueRef } from '../src/lib/issue-ref.mjs';

test('parseIssueNumber: 175 / "175" / "#175" / " #175 " → 175', () => {
  assert.equal(parseIssueNumber(175), 175);
  assert.equal(parseIssueNumber('175'), 175);
  assert.equal(parseIssueNumber('#175'), 175);
  assert.equal(parseIssueNumber(' #175 '), 175);
});

test('parseIssueNumber: inválidos → null (soft, nunca lança)', () => {
  assert.equal(parseIssueNumber('abc'), null);
  assert.equal(parseIssueNumber(''), null);
  assert.equal(parseIssueNumber(null), null);
  assert.equal(parseIssueNumber(undefined), null);
  assert.equal(parseIssueNumber(0), null);
  assert.equal(parseIssueNumber(-5), null);
  assert.equal(parseIssueNumber(1.5), null);
  assert.equal(parseIssueNumber('##175'), null, 'só UM # de prefixo é aceito');
});

test('requireIssueNumber: válido devolve número; inválido lança com contexto', () => {
  assert.equal(requireIssueNumber('#175'), 175);
  assert.throws(() => requireIssueNumber('abc', 'checkpoint'), /checkpoint:/);
  assert.throws(() => requireIssueNumber(null), /issue:/);
});

test('canonicalIssueRef: sempre "#<n>" — nunca dobra o #', () => {
  assert.equal(canonicalIssueRef(175), '#175');
  assert.equal(canonicalIssueRef('175'), '#175');
  assert.equal(canonicalIssueRef('#175'), '#175');
  assert.throws(() => canonicalIssueRef('x'));
});

/**
 * Testes dos helpers puros de sync (node:test built-in, zero deps).
 * Rodar: node --test packages/cli/test/sync-helpers.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parsePrNumber } from '../src/github/lib/sync-helpers.mjs';
import { normalizeStatus } from '../src/github/lib/sync-helpers.mjs';

// ── parsePrNumber ─────────────────────────────────────────────────────────────

test('parsePrNumber: URL normal', () => {
  assert.equal(parsePrNumber('https://github.com/owner/repo/pull/42'), '42');
});

test('parsePrNumber: URL com trailing slash', () => {
  assert.equal(parsePrNumber('https://github.com/owner/repo/pull/42/'), '42');
});

test('parsePrNumber: URL com query string', () => {
  assert.equal(parsePrNumber('https://github.com/owner/repo/pull/42?tab=files'), '42');
});

test('parsePrNumber: URL com fragment/hash', () => {
  assert.equal(parsePrNumber('https://github.com/owner/repo/pull/42#issuecomment-123'), '42');
});

test('parsePrNumber: URL inválida (sem /pull/)', () => {
  assert.throws(
    () => parsePrNumber('https://github.com/owner/repo/issues/42'),
    /URL de PR inválida/,
  );
});

test('parsePrNumber: string vazia lança erro', () => {
  assert.throws(() => parsePrNumber(''), /URL de PR inválida/);
});

test('parsePrNumber: null lança erro', () => {
  assert.throws(() => parsePrNumber(null), /URL de PR inválida/);
});

test('parsePrNumber: URL com sufixo de path adicional (não é PR)', () => {
  // /pull/42/commits não tem um /pull/<N> seguido de separador válido no final do número
  // O regex aceita /pull/42 dentro de /pull/42/commits porque tem / depois do 42
  assert.equal(parsePrNumber('https://github.com/owner/repo/pull/42/commits'), '42');
});

// ── normalizeStatus ───────────────────────────────────────────────────────────

test('normalizeStatus: espaços', () => {
  assert.equal(normalizeStatus('In Progress'), 'inprogress');
});

test('normalizeStatus: underscore', () => {
  assert.equal(normalizeStatus('in_progress'), 'inprogress');
});

test('normalizeStatus: hífen', () => {
  assert.equal(normalizeStatus('in-progress'), 'inprogress');
});

test('normalizeStatus: maiúsculas mistas', () => {
  assert.equal(normalizeStatus('IN-PROGRESS'), 'inprogress');
});

test('normalizeStatus: string simples', () => {
  assert.equal(normalizeStatus('Done'), 'done');
});

test('normalizeStatus: Review com variação de caixa', () => {
  assert.equal(normalizeStatus('REVIEW'), 'review');
});

test('normalizeStatus: null → string vazia', () => {
  assert.equal(normalizeStatus(null), '');
});

test('normalizeStatus: undefined → string vazia', () => {
  assert.equal(normalizeStatus(undefined), '');
});

/**
 * Testes de github/lib/issue-search.mjs (funções puras via seam _search) +
 * wiring dos plugins que a consomem (check/issues, make/issue).
 * Rodar: cd packages/cli && node --test test/issue-search.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeTitle, findDuplicateIssues, VALID_STATES } from '../src/github/lib/issue-search.mjs';

test('normalizeTitle: trim + colapsa espaços + lowercase; null/undefined → ""', () => {
  assert.equal(normalizeTitle('  Fix   Bug  '), 'fix bug');
  assert.equal(normalizeTitle('ABC'), 'abc');
  assert.equal(normalizeTitle(null), '');
  assert.equal(normalizeTitle(undefined), '');
});

test('VALID_STATES: open/closed/all e nada mais', () => {
  assert.ok(VALID_STATES.has('open') && VALID_STATES.has('closed') && VALID_STATES.has('all'));
  assert.ok(!VALID_STATES.has('foo'));
});

test('findDuplicateIssues: match exato normalizado; ignora não-idênticos', () => {
  const fake = () => [
    { number: 765, title: 'Bug: X', url: 'https://x/765' },
    { number: 700, title: 'Outra coisa', url: 'https://x/700' },
  ];
  const dups = findDuplicateIssues('bug:  x', { _search: fake });
  assert.equal(dups.length, 1);
  assert.equal(dups[0].number, 765);
});

test('findDuplicateIssues: sem match → array vazio', () => {
  const fake = () => [{ number: 1, title: 'nada a ver', url: 'u' }];
  assert.deepEqual(findDuplicateIssues('Bug: X', { _search: fake }), []);
});

test('findDuplicateIssues: título vazio → nunca duplica (não casa título vazio)', () => {
  const fake = () => [{ number: 1, title: '', url: 'u' }];
  assert.deepEqual(findDuplicateIssues('', { _search: fake }), []);
});

test('wiring: check/issues exporta plugin válido', async () => {
  const mod = await import('../src/github/check/issues.mjs');
  assert.equal(mod.default.name, 'github-check-issues');
  assert.equal(typeof mod.default.run, 'function');
});

test('wiring: make/issue ainda importa e exporta run (guard não quebra o módulo)', async () => {
  const mod = await import('../src/github/make/issue.mjs');
  assert.equal(typeof mod.default.run, 'function');
});

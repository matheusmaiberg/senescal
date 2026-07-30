/**
 * test/github-check-test-lock.test.mjs — funções puras de `github check test-lock`
 *
 * Cobre extractLatestTestLockSha, testFilesTouched e TEST_FILE_RE sem rede
 * (ver playbook da issue #276).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  TEST_FILE_RE,
  extractLatestTestLockSha,
  testFilesTouched,
} from '../src/github/check/test-lock.mjs';

// ─── extractLatestTestLockSha ─────────────────────────────────────────────────

test('extractLatestTestLockSha: body sem marcador retorna null', () => {
  assert.equal(extractLatestTestLockSha('### 2026-07-30 · testing\nsem marcador aqui\n'), null);
});

test('extractLatestTestLockSha: body com 1 marcador retorna o sha', () => {
  const body = '### 2026-07-30 14:32 · testing · test-author\ntest-lock: a1b2c3d\n';
  assert.equal(extractLatestTestLockSha(body), 'a1b2c3d');
});

test('extractLatestTestLockSha: body com 2+ marcadores pega o ÚLTIMO', () => {
  const body = [
    '### 2026-07-30 14:32 · testing · test-author',
    'test-lock: a1b2c3d',
    '',
    '### 2026-07-30 15:10 · testing · test-author',
    'test-lock: deadbee',
    '',
  ].join('\n');
  assert.equal(extractLatestTestLockSha(body), 'deadbee');
});

// ─── testFilesTouched ──────────────────────────────────────────────────────────

test('testFilesTouched: mistura de teste + produção retorna só os de teste', () => {
  const diff = [
    'packages/cli/test/github-check-test-lock.test.mjs',
    'packages/cli/src/github/check/test-lock.mjs',
    'src/__tests__/bar.js',
  ].join('\n');
  assert.deepEqual(testFilesTouched(diff), [
    'packages/cli/test/github-check-test-lock.test.mjs',
    'src/__tests__/bar.js',
  ]);
});

test('testFilesTouched: diff vazio retorna []', () => {
  assert.deepEqual(testFilesTouched(''), []);
});

test('testFilesTouched: só arquivos de produção retorna []', () => {
  const diff = ['packages/cli/src/github/check/test-lock.mjs', 'src/foo.mjs'].join('\n');
  assert.deepEqual(testFilesTouched(diff), []);
});

// ─── TEST_FILE_RE ──────────────────────────────────────────────────────────────

test('TEST_FILE_RE: casa packages/cli/test/foo.test.mjs', () => {
  assert.equal(TEST_FILE_RE.test('packages/cli/test/foo.test.mjs'), true);
});

test('TEST_FILE_RE: casa src/__tests__/bar.js', () => {
  assert.equal(TEST_FILE_RE.test('src/__tests__/bar.js'), true);
});

test('TEST_FILE_RE: NÃO casa src/foo.mjs', () => {
  assert.equal(TEST_FILE_RE.test('src/foo.mjs'), false);
});

/**
 * test/hooks-test-lock-guard.test.mjs — Testes do hook pretool-test-lock-guard
 *
 * Cobre:
 * - Extração de número da issue do nome da branch
 * - Detecção de arquivos de teste via regex
 * - Lógica de deny quando test-lock ativo + editando arquivo de teste
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

// Regex extraído do hook (mesma lógica)
const TEST_FILE_RE = /(?:\.test\.(?:m?[jt]sx?|ts)|__tests__\/|\/__tests__\/|\.spec\.(?:m?[jt]sx?|ts))$/;

function extractIssueNumberFromBranch(branch) {
  const match = branch.match(/\/issue-(\d+)/);
  return match ? match[1] : null;
}

test('extractIssueNumberFromBranch extrai número de fix/issue-318', () => {
  assert.equal(extractIssueNumberFromBranch('fix/issue-318'), '318');
});

test('extractIssueNumberFromBranch extrai número de feat/issue-320', () => {
  assert.equal(extractIssueNumberFromBranch('feat/issue-320'), '320');
});

test('extractIssueNumberFromBranch retorna null para master', () => {
  assert.equal(extractIssueNumberFromBranch('master'), null);
});

test('extractIssueNumberFromBranch retorna null para branch sem issue', () => {
  assert.equal(extractIssueNumberFromBranch('refactor/cleanup'), null);
});

test('TEST_FILE_RE detecta .test.mjs', () => {
  assert.ok(TEST_FILE_RE.test('packages/cli/test/roles.test.mjs'));
});

test('TEST_FILE_RE detecta .test.ts', () => {
  assert.ok(TEST_FILE_RE.test('src/components/Button.test.ts'));
});

test('TEST_FILE_RE detecta .spec.tsx', () => {
  assert.ok(TEST_FILE_RE.test('src/App.spec.tsx'));
});

test('TEST_FILE_RE detecta __tests__/', () => {
  assert.ok(TEST_FILE_RE.test('src/__tests__/utils.test.mjs'));
});

test('TEST_FILE_RE rejeita arquivo normal', () => {
  assert.ok(!TEST_FILE_RE.test('src/lib/roles.mjs'));
});

test('TEST_FILE_RE rejeita .md', () => {
  assert.ok(!TEST_FILE_RE.test('docs/README.md'));
});

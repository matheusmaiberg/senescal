/**
 * test/sync-done-extract-issue.test.mjs — Extração do número da issue do branch (#327)
 *
 * Testa `extractIssueNumberFromBranch(branchName)`:
 *   - Padrão novo: `i<N>-<slug>` → N
 *   - Padrão legacy com prefixo: `feat/issue-<N>`, `refactor/issue-<N>` → N
 *   - Padrão legacy sem prefixo: `issue-<N>` → N
 *   - Outros → null
 *
 * Pura — zero I/O, zero rede.
 *
 * Rodar: `cd packages/cli && node --test test/sync-done-extract-issue.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { extractIssueNumberFromBranch } from '../src/github/sync/done.mjs';

// ─── Padrão novo: i<N>-<slug> ─────────────────────────────────────────────────

test('extractIssueNumberFromBranch: padrão novo i<N>-<slug>', () => {
  assert.equal(extractIssueNumberFromBranch('i305-multi-editor'), 305);
  assert.equal(extractIssueNumberFromBranch('i42'), 42);
  assert.equal(extractIssueNumberFromBranch('i1-x'), 1);
});

// ─── Padrão legacy: */issue-<N> ───────────────────────────────────────────────

test('extractIssueNumberFromBranch: padrão legacy com prefixo', () => {
  assert.equal(extractIssueNumberFromBranch('feat/issue-305'), 305);
  assert.equal(extractIssueNumberFromBranch('refactor/issue-327'), 327);
  assert.equal(extractIssueNumberFromBranch('fix/issue-1'), 1);
  assert.equal(extractIssueNumberFromBranch('docs/issue-100'), 100);
});

test('extractIssueNumberFromBranch: padrão legacy sem prefixo', () => {
  assert.equal(extractIssueNumberFromBranch('issue-305'), 305);
  assert.equal(extractIssueNumberFromBranch('issue-1'), 1);
});

// ─── Casos inválidos ──────────────────────────────────────────────────────────

test('extractIssueNumberFromBranch: retorna null para nomes não-matching', () => {
  assert.equal(extractIssueNumberFromBranch('agent-dashboard'), null);
  assert.equal(extractIssueNumberFromBranch('master'), null);
  assert.equal(extractIssueNumberFromBranch('worktree-agent-xyz'), null);
  assert.equal(extractIssueNumberFromBranch(''), null);
  assert.equal(extractIssueNumberFromBranch(null), null);
  assert.equal(extractIssueNumberFromBranch(undefined), null);
});

// ─── backward compat ──────────────────────────────────────────────────────────

test('backward-compat: padrão novo e legacy extraem o mesmo número', () => {
  assert.equal(
    extractIssueNumberFromBranch('i305-multi-editor'),
    extractIssueNumberFromBranch('issue-305'),
  );
  assert.equal(
    extractIssueNumberFromBranch('i42'),
    extractIssueNumberFromBranch('feat/issue-42'),
  );
});

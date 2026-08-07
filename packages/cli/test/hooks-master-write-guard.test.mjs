/**
 * test/hooks-master-write-guard.test.mjs — Testes da rule master-write-guard
 *
 * Cobre (só as partes puras — nada de spawn):
 * - extractTargetPath: ferramentas de escrita × ferramentas não-escrita
 * - matches: Write com path → true; Read → false
 * - isExempted: isenção por prefixo com limite de segmento
 * - findContainingWorktree: prefixo mais longo, fora do repo,
 *   case-insensitive/backslash (Windows)
 * - meta: nome e eventos
 *
 * Fail-open de execute() (listWorktrees() → [] ⇒ null) verificado por leitura
 * de código: execute retorna null antes de qualquer deny quando entries é
 * vazio (caminho de erro/fora de repo de listWorktrees).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  meta,
  extractTargetPath,
  matches,
  isExempted,
  findContainingWorktree,
} from '../templates/claude/hooks/rules/master-write-guard.mjs';

// ── meta ────────────────────────────────────────────────────────────────────

test('meta: name é master-write-guard', () => {
  assert.equal(meta.name, 'master-write-guard');
});

test('meta: events inclui PreToolUse', () => {
  assert.ok(meta.events.includes('PreToolUse'));
});

// ── extractTargetPath ───────────────────────────────────────────────────────

test('extractTargetPath: Write → file_path', () => {
  assert.equal(
    extractTargetPath({
      tool_name: 'Write',
      tool_input: { file_path: 'C:/repo/docs/x.md' },
    }),
    'C:/repo/docs/x.md'
  );
});

test('extractTargetPath: Edit → file_path', () => {
  assert.equal(
    extractTargetPath({
      tool_name: 'Edit',
      tool_input: { file_path: 'C:/repo/docs/x.md' },
    }),
    'C:/repo/docs/x.md'
  );
});

test('extractTargetPath: MultiEdit → file_path', () => {
  assert.equal(
    extractTargetPath({
      tool_name: 'MultiEdit',
      tool_input: { file_path: 'C:/repo/docs/x.md' },
    }),
    'C:/repo/docs/x.md'
  );
});

test('extractTargetPath: NotebookEdit → notebook_path', () => {
  assert.equal(
    extractTargetPath({
      tool_name: 'NotebookEdit',
      tool_input: { notebook_path: 'C:/repo/nb.ipynb' },
    }),
    'C:/repo/nb.ipynb'
  );
});

test('extractTargetPath: Bash → string vazia', () => {
  assert.equal(
    extractTargetPath({
      tool_name: 'Bash',
      tool_input: { command: 'echo docs/x.md > docs/x.md' },
    }),
    ''
  );
});

test('extractTargetPath: Read → string vazia', () => {
  assert.equal(
    extractTargetPath({
      tool_name: 'Read',
      tool_input: { file_path: 'C:/repo/docs/x.md' },
    }),
    ''
  );
});

test('extractTargetPath: Write sem file_path → string vazia', () => {
  assert.equal(
    extractTargetPath({ tool_name: 'Write', tool_input: {} }),
    ''
  );
});

// ── matches ─────────────────────────────────────────────────────────────────

test('matches: Write com path → true', () => {
  assert.equal(
    matches({
      tool_name: 'Write',
      tool_input: { file_path: 'C:/repo/docs/x.md' },
    }),
    true
  );
});

test('matches: Read → false', () => {
  assert.equal(
    matches({
      tool_name: 'Read',
      tool_input: { file_path: 'C:/repo/docs/x.md' },
    }),
    false
  );
});

// ── isExempted ──────────────────────────────────────────────────────────────

test('isExempted: .prismanage/work/pb.md → true', () => {
  assert.equal(isExempted('.prismanage/work/pb.md'), true);
});

test('isExempted: .prismanage (prefixo exato) → true', () => {
  assert.equal(isExempted('.prismanage'), true);
});

test('isExempted: .prismanageiro/x.md → false (limite de segmento)', () => {
  assert.equal(isExempted('.prismanageiro/x.md'), false);
});

test('isExempted: docs/x.md → false', () => {
  assert.equal(isExempted('docs/x.md'), false);
});

test('isExempted: forma com backslash .prismanage\\falhas.md → true', () => {
  assert.equal(isExempted('.prismanage\\falhas.md'), true);
});

// ── findContainingWorktree ──────────────────────────────────────────────────

const ENTRIES = [
  { path: 'C:/repo', branch: 'master', isMain: true },
  { path: 'C:/repo/worktrees/i1', branch: 'feat/issue-1', isMain: false },
];

test('findContainingWorktree: arquivo em worktree isolada → prefixo mais longo', () => {
  const hit = findContainingWorktree(ENTRIES, 'C:/repo/worktrees/i1/src/a.mjs');
  assert.ok(hit);
  assert.equal(hit.entry.isMain, false);
  assert.equal(hit.entry.branch, 'feat/issue-1');
  assert.equal(hit.relPath, 'src/a.mjs');
});

test('findContainingWorktree: arquivo na worktree principal → main + relPath', () => {
  const hit = findContainingWorktree(ENTRIES, 'C:/repo/packages/cli/src/x.mjs');
  assert.ok(hit);
  assert.equal(hit.entry.isMain, true);
  assert.equal(hit.relPath, 'packages/cli/src/x.mjs');
});

test('findContainingWorktree: fora de qualquer worktree → null', () => {
  assert.equal(findContainingWorktree(ENTRIES, 'C:/outro/lugar/x.md'), null);
});

test('findContainingWorktree: case-insensitive + backslash → main', () => {
  const hit = findContainingWorktree(ENTRIES, 'c:\\REPO\\docs\\x.md');
  assert.ok(hit);
  assert.equal(hit.entry.isMain, true);
  assert.equal(hit.relPath, 'docs/x.md');
});

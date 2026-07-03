/**
 * test/journal.test.mjs — funções puras do diário de implementação (node --test)
 *
 * Testa: renderJournalEntry, hasJournalMarker, isLastEntryDuplicate.
 * Zero rede — as funções com REST (appendJournalEntry) não são cobertas aqui.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  renderJournalEntry,
  hasJournalMarker,
  isLastEntryDuplicate,
  JOURNAL_MARKER,
  JOURNAL_HEADER,
} from '../src/github/lib/journal.mjs';

// ─── renderJournalEntry ───────────────────────────────────────────────────────

test('renderJournalEntry: formato canônico', () => {
  const out = renderJournalEntry({ date: '2026-07-03', stage: 'implementing', text: 'worktree X criada' });
  assert.equal(out, '### 2026-07-03 · implementing\nworktree X criada\n');
});

test('renderJournalEntry: stage com hífen (fix-1)', () => {
  const out = renderJournalEntry({ date: '2026-07-03', stage: 'fix-1', text: 'corrigido lint' });
  assert.equal(out, '### 2026-07-03 · fix-1\ncorrigido lint\n');
});

test('renderJournalEntry: texto com múltiplas linhas é preservado', () => {
  const text = 'linha 1\nlinha 2';
  const out = renderJournalEntry({ date: '2026-07-03', stage: 'review', text });
  assert.ok(out.includes('linha 1\nlinha 2'));
});

test('renderJournalEntry: determinístico (mesmo input → mesmo output)', () => {
  const args = { date: '2026-07-03', stage: 'spec', text: 'planejado' };
  assert.equal(renderJournalEntry(args), renderJournalEntry(args));
});

// ─── hasJournalMarker ────────────────────────────────────────────────────────

test('hasJournalMarker: detecta marker na primeira linha após header', () => {
  const body = `${JOURNAL_HEADER}\n${JOURNAL_MARKER}\n\n### 2026-07-03 · implementing\nnota\n`;
  assert.equal(hasJournalMarker(body), true);
});

test('hasJournalMarker: detecta marker em qualquer posição', () => {
  const body = `texto anterior\n${JOURNAL_MARKER}\ntexto posterior`;
  assert.equal(hasJournalMarker(body), true);
});

test('hasJournalMarker: retorna false sem marker', () => {
  const body = '## Comentário normal\nSem nada especial';
  assert.equal(hasJournalMarker(body), false);
});

test('hasJournalMarker: retorna false em string vazia', () => {
  assert.equal(hasJournalMarker(''), false);
});

test('hasJournalMarker: retorna false quando body é undefined/null', () => {
  assert.equal(hasJournalMarker(undefined), false);
  assert.equal(hasJournalMarker(null), false);
});

// ─── isLastEntryDuplicate ─────────────────────────────────────────────────────

const BASE_BODY = [
  JOURNAL_HEADER,
  JOURNAL_MARKER,
  '',
  '### 2026-07-01 · spec',
  'planejado',
  '',
  '### 2026-07-02 · implementing',
  'worktree criada',
  '',
].join('\n');

test('isLastEntryDuplicate: detecta última entrada idêntica (stage + text)', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY, 'implementing', 'worktree criada'), true);
});

test('isLastEntryDuplicate: retorna false quando stage difere', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY, 'review', 'worktree criada'), false);
});

test('isLastEntryDuplicate: retorna false quando text difere', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY, 'implementing', 'outra nota'), false);
});

test('isLastEntryDuplicate: retorna false quando body vazio', () => {
  assert.equal(isLastEntryDuplicate('', 'implementing', 'nota'), false);
});

test('isLastEntryDuplicate: retorna false quando body sem headings', () => {
  const body = `${JOURNAL_HEADER}\n${JOURNAL_MARKER}\n`;
  assert.equal(isLastEntryDuplicate(body, 'implementing', 'nota'), false);
});

test('isLastEntryDuplicate: última entrada é a mais recente (não a primeira)', () => {
  // spec é a PRIMEIRA entrada, não a última — não deve ser reportada como duplicata
  assert.equal(isLastEntryDuplicate(BASE_BODY, 'spec', 'planejado'), false);
});

test('isLastEntryDuplicate: compara text trimado (ignora espaço extra)', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY, 'implementing', '  worktree criada  '), true);
});

// ─── Constantes exportadas ────────────────────────────────────────────────────

test('JOURNAL_MARKER é o valor esperado', () => {
  assert.equal(JOURNAL_MARKER, '<!-- prismanage:journal -->');
});

test('JOURNAL_HEADER é o valor esperado', () => {
  assert.equal(JOURNAL_HEADER, '## 📓 Diário de implementação');
});

/**
 * test/cycle.test.mjs — Funções puras de análise de ciclo (node --test)
 *
 * Testa: parseJournalEntries, parseReviewCycles, summarizeCycle, formatCycleSummary, formatDuration.
 * Zero rede — funções em src/github/lib/cycle.mjs são puramente determinísticas.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseJournalEntries,
  parseReviewCycles,
  summarizeCycle,
  formatCycleSummary,
  formatDuration,
} from '../src/github/lib/cycle.mjs';

// ─── Fixtures de diário ───────────────────────────────────────────────────────

const JOURNAL_MARKER = '<!-- prismanage:journal -->';

// Formato v0.2.0: sem hora, sem ator
const BODY_NO_TIME_NO_ACTOR = [
  '## 📓 Diário de implementação',
  JOURNAL_MARKER,
  '',
  '### 2026-07-01 · spec',
  'planejado',
  '',
  '### 2026-07-02 · implementing',
  'worktree criada',
  '',
].join('\n');

// Formato v0.3.0: sem hora, com ator
const BODY_NO_TIME_WITH_ACTOR = [
  '## 📓 Diário de implementação',
  JOURNAL_MARKER,
  '',
  '### 2026-07-01 · spec · spec-planner · fable',
  'planejado',
  '',
  '### 2026-07-02 · implementing · implementor · sonnet',
  'worktree criada',
  '',
].join('\n');

// Formato v0.3.0+: com hora, sem ator
const BODY_WITH_TIME_NO_ACTOR = [
  '## 📓 Diário de implementação',
  JOURNAL_MARKER,
  '',
  '### 2026-07-01 10:00 · spec',
  'planejado',
  '',
  '### 2026-07-01 11:30 · implementing',
  'worktree criada',
  '',
].join('\n');

// Formato v0.3.0+: com hora e ator
const BODY_WITH_TIME_WITH_ACTOR = [
  '## 📓 Diário de implementação',
  JOURNAL_MARKER,
  '',
  '### 2026-07-01 09:00 · spec · spec-planner · fable',
  'planejado',
  '',
  '### 2026-07-01 10:30 · implementing · implementor · sonnet',
  'worktree criada',
  '',
  '### 2026-07-01 12:00 · fix-1 · implementor · sonnet',
  'corrigido lint',
  '',
  '### 2026-07-01 14:00 · review · pr-reviewer · opus',
  'revisão feita',
  '',
].join('\n');

// Diário misto: algumas entradas sem hora, outras com hora
const BODY_MIXED = [
  '## 📓 Diário de implementação',
  JOURNAL_MARKER,
  '',
  '### 2026-07-01 · spec',
  'planejado (legado, sem hora)',
  '',
  '### 2026-07-02 10:00 · implementing · implementor · sonnet',
  'worktree criada',
  '',
  '### 2026-07-02 11:30 · review · pr-reviewer · opus',
  'gates verdes',
  '',
].join('\n');

// ─── parseJournalEntries ──────────────────────────────────────────────────────

test('parseJournalEntries: formato sem hora sem ator (v0.2.0)', () => {
  const entries = parseJournalEntries(BODY_NO_TIME_NO_ACTOR);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].stage, 'spec');
  assert.equal(entries[0].time, null);
  assert.equal(entries[0].actor, null);
  assert.equal(entries[1].stage, 'implementing');
  assert.equal(entries[1].time, null);
  assert.equal(entries[1].actor, null);
});

test('parseJournalEntries: formato sem hora com ator (v0.3.0)', () => {
  const entries = parseJournalEntries(BODY_NO_TIME_WITH_ACTOR);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].actor, 'spec-planner · fable');
  assert.equal(entries[0].time, null);
  assert.equal(entries[1].actor, 'implementor · sonnet');
});

test('parseJournalEntries: formato com hora sem ator', () => {
  const entries = parseJournalEntries(BODY_WITH_TIME_NO_ACTOR);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].time, '10:00');
  assert.equal(entries[0].actor, null);
  assert.equal(entries[1].time, '11:30');
});

test('parseJournalEntries: formato com hora e ator', () => {
  const entries = parseJournalEntries(BODY_WITH_TIME_WITH_ACTOR);
  assert.equal(entries.length, 4);
  assert.equal(entries[0].time, '09:00');
  assert.equal(entries[0].actor, 'spec-planner · fable');
  assert.equal(entries[2].stage, 'fix-1');
  assert.equal(entries[2].actor, 'implementor · sonnet');
});

test('parseJournalEntries: duração calculada entre entradas com hora', () => {
  const entries = parseJournalEntries(BODY_WITH_TIME_NO_ACTOR);
  // 10:00 → 11:30 = 90 minutos = 5400000 ms
  assert.equal(entries[0].durationMs, 90 * 60 * 1000);
  // Última entrada: sem próxima, duração null
  assert.equal(entries[1].durationMs, null);
});

test('parseJournalEntries: sem hora → durationMs null em todas', () => {
  const entries = parseJournalEntries(BODY_NO_TIME_NO_ACTOR);
  assert.equal(entries[0].durationMs, null);
  assert.equal(entries[1].durationMs, null);
});

test('parseJournalEntries: diário misto — duração somente entre entradas com hora', () => {
  const entries = parseJournalEntries(BODY_MIXED);
  assert.equal(entries.length, 3);
  // Primeira entrada sem hora: duração null
  assert.equal(entries[0].durationMs, null);
  // Segundo para terceiro: ambos têm hora → duração calculável
  assert.equal(entries[1].durationMs, 90 * 60 * 1000); // 10:00 → 11:30
});

test('parseJournalEntries: retorna [] para body sem marker', () => {
  assert.deepEqual(parseJournalEntries('## sem marker\nnada'), []);
});

test('parseJournalEntries: retorna [] para body vazio', () => {
  assert.deepEqual(parseJournalEntries(''), []);
  assert.deepEqual(parseJournalEntries(null), []);
});

test('parseJournalEntries: date e stage corretos em todos os formatos', () => {
  // Verifica que date é sempre YYYY-MM-DD
  const entries = parseJournalEntries(BODY_WITH_TIME_WITH_ACTOR);
  for (const e of entries) {
    assert.match(e.date, /^\d{4}-\d{2}-\d{2}$/);
  }
});

// ─── parseReviewCycles ────────────────────────────────────────────────────────

const REVIEW_C1 = {
  body: '## 🔍 Review c1 — pr-reviewer · opus — needs_fixes\n<!-- prismanage:review c1 -->\n\nfindings...',
};

const REVIEW_C2 = {
  body: '## 🔍 Review c2 — pr-reviewer · opus — approve\n<!-- prismanage:review c2 -->\n\nfindings...',
};

const JOURNAL_COMMENT = {
  body: `## 📓 Diário\n${JOURNAL_MARKER}\n\n### 2026-07-01 · spec\nnota\n`,
};

test('parseReviewCycles: extrai ciclos ordenados por número', () => {
  const cycles = parseReviewCycles([REVIEW_C2, REVIEW_C1, JOURNAL_COMMENT]);
  assert.equal(cycles.length, 2);
  assert.equal(cycles[0].cycle, 1);
  assert.equal(cycles[0].verdict, 'needs_fixes');
  assert.equal(cycles[1].cycle, 2);
  assert.equal(cycles[1].verdict, 'approve');
});

test('parseReviewCycles: ignora comentários sem marker de review', () => {
  const cycles = parseReviewCycles([JOURNAL_COMMENT, { body: 'comentário normal' }]);
  assert.equal(cycles.length, 0);
});

test('parseReviewCycles: verdict unknown quando header não bate', () => {
  const weird = { body: '<!-- prismanage:review c3 -->\nsem header canônico' };
  const cycles = parseReviewCycles([weird]);
  assert.equal(cycles.length, 1);
  assert.equal(cycles[0].verdict, 'unknown');
});

test('parseReviewCycles: lista vazia → []', () => {
  assert.deepEqual(parseReviewCycles([]), []);
});

// ─── summarizeCycle ───────────────────────────────────────────────────────────

test('summarizeCycle: conta entradas por ator', () => {
  const entries = parseJournalEntries(BODY_WITH_TIME_WITH_ACTOR);
  const reviews = [];
  const s = summarizeCycle(entries, reviews);
  assert.equal(s.actorCounts['spec-planner · fable'], 1);
  assert.equal(s.actorCounts['implementor · sonnet'], 2); // implementing + fix-1
  assert.equal(s.actorCounts['pr-reviewer · opus'], 1);
});

test('summarizeCycle: contagem de fix cycles', () => {
  const entries = parseJournalEntries(BODY_WITH_TIME_WITH_ACTOR);
  const s = summarizeCycle(entries, []);
  assert.equal(s.fixCycles, 1); // só fix-1
});

test('summarizeCycle: tempo total entre primeira e última entrada com hora', () => {
  const entries = parseJournalEntries(BODY_WITH_TIME_WITH_ACTOR);
  const s = summarizeCycle(entries, []);
  // 09:00 → 14:00 = 5h = 300 min = 18000000 ms
  assert.equal(s.totalMs, 5 * 60 * 60 * 1000);
});

test('summarizeCycle: totalMs null quando menos de 2 entradas com hora', () => {
  const entries = parseJournalEntries(BODY_NO_TIME_NO_ACTOR);
  const s = summarizeCycle(entries, []);
  assert.equal(s.totalMs, null);
});

test('summarizeCycle: entradas sem ator agrupadas em "(sem ator)"', () => {
  const entries = parseJournalEntries(BODY_NO_TIME_NO_ACTOR);
  const s = summarizeCycle(entries, []);
  assert.equal(s.actorCounts['(sem ator)'], 2);
});

// ─── formatDuration ───────────────────────────────────────────────────────────

test('formatDuration: null → "?"', () => {
  assert.equal(formatDuration(null), '?');
});

test('formatDuration: 90 min → "1h 30m"', () => {
  assert.equal(formatDuration(90 * 60 * 1000), '1h 30m');
});

test('formatDuration: 45 min → "45m"', () => {
  assert.equal(formatDuration(45 * 60 * 1000), '45m');
});

test('formatDuration: 0 min → "0m"', () => {
  assert.equal(formatDuration(0), '0m');
});

test('formatDuration: 300 min (5h) → "5h 0m"', () => {
  assert.equal(formatDuration(300 * 60 * 1000), '5h 0m');
});

// ─── formatCycleSummary ───────────────────────────────────────────────────────

test('formatCycleSummary: contém header com número da issue', () => {
  const entries = parseJournalEntries(BODY_WITH_TIME_WITH_ACTOR);
  const reviews = parseReviewCycles([REVIEW_C1]);
  const s = formatCycleSummary(summarizeCycle(entries, reviews), 42);
  const text = s.join('\n');
  assert.ok(text.includes('#42'));
});

test('formatCycleSummary: duração "?" para entradas sem hora', () => {
  const entries = parseJournalEntries(BODY_NO_TIME_NO_ACTOR);
  const s = formatCycleSummary(summarizeCycle(entries, []), 1);
  const text = s.join('\n');
  assert.ok(text.includes('?'));
});

test('formatCycleSummary: mostra durações calculadas para entradas com hora', () => {
  const entries = parseJournalEntries(BODY_WITH_TIME_NO_ACTOR);
  const s = formatCycleSummary(summarizeCycle(entries, []), 1);
  const text = s.join('\n');
  // 10:00 → 11:30 = 90m = 1h 30m
  assert.ok(text.includes('1h 30m'));
});

test('formatCycleSummary: lista reviews com verdict', () => {
  const entries = parseJournalEntries(BODY_WITH_TIME_WITH_ACTOR);
  const reviews = parseReviewCycles([REVIEW_C1, REVIEW_C2]);
  const s = formatCycleSummary(summarizeCycle(entries, reviews), 5);
  const text = s.join('\n');
  assert.ok(text.includes('c1: needs_fixes'));
  assert.ok(text.includes('c2: approve'));
});

test('formatCycleSummary: diário misto mostra "?" onde falta hora', () => {
  const entries = parseJournalEntries(BODY_MIXED);
  const s = formatCycleSummary(summarizeCycle(entries, []), 99);
  const text = s.join('\n');
  // Primeira entrada sem hora deve mostrar "?"
  assert.ok(text.includes('?'));
  // Mas a duração entre as duas entradas com hora deve aparecer (90m = 1h 30m)
  assert.ok(text.includes('1h 30m'));
});

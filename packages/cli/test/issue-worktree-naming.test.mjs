/**
 * test/issue-worktree-naming.test.mjs — Nomenclatura de worktree de issue (#327)
 *
 * Testa as funções puras de geração e parsing de nomes de worktree de issue:
 *   - `buildIssueWorktreeName(issueNumber, title)` → `i<N>-<slug>` (novo)
 *   - `extractTitleSlug(title)` → slug extraído do título
 *   - `parseIssueWorktreeName(name)` → número da issue (novo `i<N>-*` ou legacy `issue-<N>`)
 *
 * Todas as funções são puras — zero I/O, 100% testáveis sem mock.
 *
 * Rodar: `cd packages/cli && node --test test/issue-worktree-naming.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildIssueWorktreeName,
  extractTitleSlug,
  parseIssueWorktreeName,
} from '../src/agent/lib/worktree.mjs';

// ─── extractTitleSlug ──────────────────────────────────────────────────────────

test('extractTitleSlug: extrai 4 palavras significativas', () => {
  assert.equal(extractTitleSlug('ide editor — multi-editor (detect + open)'), 'ide-editor-multi-editor');
});

test('extractTitleSlug: remove prefixo conventional commit', () => {
  assert.equal(extractTitleSlug('refactor(agent-sync): redesign arquitetura worktrees'), 'redesign-arquitetura-worktrees');
});

test('extractTitleSlug: remove prefixo com scope', () => {
  assert.equal(extractTitleSlug('feat(worktree): nova nomenclatura de branches'), 'nova-nomenclatura-branches');
});

test('extractTitleSlug: remove stopwords (artigos/preposições)', () => {
  // "da" e "de" são stopwords; "a" também
  assert.equal(extractTitleSlug('melhoria da nomenclatura de worktree da issue'), 'melhoria-nomenclatura-worktree-issue');
});

test('extractTitleSlug: remove separadores (—, –, :)', () => {
  // auto-heal é UMA palavra (com hífen), conta como 1 das 4 palavras
  assert.equal(extractTitleSlug('ide health — check + auto-heal da worktree IDE'), 'ide-health-check-auto-heal');
});

test('extractTitleSlug: remove conteúdo entre parênteses/colchetes', () => {
  // "automático" → "ó" é removido pelo regex [^a-z0-9\s-] → "automtico"
  // (acentos não são preservados — comportamento intencional, slug só tem ASCII)
  assert.equal(extractTitleSlug('worktree cleanup (pós-merge) automatico'), 'worktree-cleanup-automatico');
});

test('extractTitleSlug: título vazio retorna string vazia', () => {
  assert.equal(extractTitleSlug(''), '');
  assert.equal(extractTitleSlug(null), '');
  assert.equal(extractTitleSlug(undefined), '');
});

test('extractTitleSlug: só stopwords retorna string vazia', () => {
  assert.equal(extractTitleSlug('a o da de em para'), '');
});

test('extractTitleSlug: limita a 4 palavras', () => {
  const slug = extractTitleSlug('um dois três quatro cinco seis sete oito');
  // 4 palavras, hifenizadas
  assert.equal(slug.split('-').length, 4);
});

// ─── buildIssueWorktreeName ────────────────────────────────────────────────────

test('buildIssueWorktreeName: formato i<N>-<slug> com título válido', () => {
  // slug: "ide-editor-multi-editor" (4 palavras; "editor" aparece 2x, mas é significativa)
  assert.equal(buildIssueWorktreeName(305, 'ide editor — multi-editor'), 'i305-ide-editor-multi-editor');
});

test('buildIssueWorktreeName: fallback i<N> quando título vazio', () => {
  assert.equal(buildIssueWorktreeName(305, ''), 'i305');
  assert.equal(buildIssueWorktreeName(305, null), 'i305');
  assert.equal(buildIssueWorktreeName(305), 'i305');
});

test('buildIssueWorktreeName: limita a 40 chars', () => {
  const longTitle = 'uma função que gera um slug muito longo com muitas palavras para testar o limite máximo de caracteres permitidos no nome';
  const result = buildIssueWorktreeName(327, longTitle);
  assert.ok(result.length <= 40, `resultado deve ter ≤40 chars (recebido: ${result.length})`);
  assert.ok(result.startsWith('i327-'));
});

test('buildIssueWorktreeName: conventional commit prefix é removido', () => {
  assert.equal(buildIssueWorktreeName(327, 'refactor(agent-sync): redesign arquitetura'), 'i327-redesign-arquitetura');
});

// ─── parseIssueWorktreeName ────────────────────────────────────────────────────

test('parseIssueWorktreeName: padrão novo i<N>-<slug>', () => {
  assert.equal(parseIssueWorktreeName('i305-multi-editor'), 305);
  assert.equal(parseIssueWorktreeName('i42'), 42);
  assert.equal(parseIssueWorktreeName('i1-x'), 1);
});

test('parseIssueWorktreeName: padrão legacy issue-<N>', () => {
  assert.equal(parseIssueWorktreeName('issue-305'), 305);
  assert.equal(parseIssueWorktreeName('issue-1'), 1);
});

test('parseIssueWorktreeName: retorna null para nomes não-matching', () => {
  assert.equal(parseIssueWorktreeName('agent-dashboard'), null);
  assert.equal(parseIssueWorktreeName('feat/issue-305'), null);
  assert.equal(parseIssueWorktreeName(''), null);
  assert.equal(parseIssueWorktreeName('abc'), null);
});

test('parseIssueWorktreeName: null/undefined → null', () => {
  assert.equal(parseIssueWorktreeName(null), null);
  assert.equal(parseIssueWorktreeName(undefined), null);
});

// ─── backward compat ───────────────────────────────────────────────────────────

test('backward-compat: ambos padrões (novo e legacy) são parseados corretamente', () => {
  // O mesmo número de issue deve ser extraído de ambos os formatos
  assert.equal(parseIssueWorktreeName('i305-multi-editor'), parseIssueWorktreeName('issue-305'));
  assert.equal(parseIssueWorktreeName('i42'), parseIssueWorktreeName('issue-42'));
});

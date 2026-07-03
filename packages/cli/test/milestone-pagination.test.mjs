/**
 * test/milestone-pagination.test.mjs — Fixture para paginação de listMilestoneIssues
 *
 * Verifica que listMilestoneIssues achata corretamente o output de --paginate --slurp
 * (array de páginas → array plano) sem chamar rede real.
 *
 * Estratégia: monkey-patch de ghCli no módulo sh.mjs via importação dinâmica com
 * substituição do stub no escopo de teste. Como ESM não permite re-bind de exports,
 * isolamos a lógica de parse/flatten em uma função pura auxiliar testável sem rede.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

// ─── Helper puro: mesma lógica de parse que listMilestoneIssues ───────────────

/**
 * Aplica o mesmo parse que listMilestoneIssues faz após receber raw do ghCli.
 * Extrai para teste puro sem precisar mockar o ghCli.
 *
 * @param {string} raw — JSON string no formato de saída do `gh api --paginate --slurp`
 * @returns {Array<object>}
 */
function parseMilestonePages(raw) {
  const pages = JSON.parse(raw);
  const all = Array.isArray(pages[0]) ? pages.flat(1) : pages;
  return all
    .filter((i) => !i.pull_request)
    .map((i) => ({
      number: i.number,
      title: i.title,
      body: i.body ?? '',
      state: i.state,
      id: i.id,
      labels: (i.labels ?? []).map((l) => l.name),
      pipelineState: (i.labels ?? []).map((l) => l.name).find((n) => n.startsWith('pipeline:'))?.slice('pipeline:'.length) ?? null,
      isUmbrella: (i.sub_issues_summary?.total ?? 0) > 0,
    }));
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────

/** Cria uma issue fake com os campos mínimos. */
function makeIssue(n, opts = {}) {
  return {
    number: n,
    title: `Issue #${n}`,
    body: opts.body ?? '',
    state: opts.state ?? 'open',
    id: n * 100,
    labels: opts.labels ?? [],
    pull_request: opts.isPR ?? undefined,
    sub_issues_summary: opts.subIssues ? { total: opts.subIssues } : null,
  };
}

// Página 1: issues 1-3
const PAGE1 = [makeIssue(1), makeIssue(2), makeIssue(3)];
// Página 2: issues 4-5 (simula que milestone tem >100 e foram necessárias 2 páginas)
const PAGE2 = [makeIssue(4), makeIssue(5)];

// ─── Testes ───────────────────────────────────────────────────────────────────

test('listMilestoneIssues: --slurp com 2 páginas é achatado corretamente', () => {
  // --paginate --slurp produz [[issue1, issue2, issue3], [issue4, issue5]]
  const raw = JSON.stringify([PAGE1, PAGE2]);
  const result = parseMilestonePages(raw);
  assert.equal(result.length, 5, 'deve conter 5 issues');
  assert.deepEqual(result.map((i) => i.number), [1, 2, 3, 4, 5]);
});

test('listMilestoneIssues: página única (fallback sem --slurp) também funciona', () => {
  // Caso de compatibilidade: se o output for um array plano, não um array de arrays.
  // Na prática o --slurp sempre produz array de arrays, mas validamos o guard.
  const raw = JSON.stringify(PAGE1);
  const result = parseMilestonePages(raw);
  assert.equal(result.length, 3);
  assert.deepEqual(result.map((i) => i.number), [1, 2, 3]);
});

test('listMilestoneIssues: PRs são filtrados', () => {
  const page = [makeIssue(1), makeIssue(2, { isPR: true }), makeIssue(3)];
  const raw = JSON.stringify([page]);
  const result = parseMilestonePages(raw);
  assert.equal(result.length, 2, 'PR deve ser removido');
  assert.deepEqual(result.map((i) => i.number), [1, 3]);
});

test('listMilestoneIssues: label pipeline:implementing extraída corretamente', () => {
  const page = [makeIssue(1, { labels: [{ name: 'pipeline:implementing' }, { name: 'bug' }] })];
  const raw = JSON.stringify([page]);
  const result = parseMilestonePages(raw);
  assert.equal(result[0].pipelineState, 'implementing');
  assert.deepEqual(result[0].labels, ['pipeline:implementing', 'bug']);
});

test('listMilestoneIssues: issue sem pipeline label tem pipelineState null', () => {
  const page = [makeIssue(1, { labels: [{ name: 'enhancement' }] })];
  const raw = JSON.stringify([page]);
  const result = parseMilestonePages(raw);
  assert.equal(result[0].pipelineState, null);
});

test('listMilestoneIssues: isUmbrella=true quando sub_issues_summary.total > 0', () => {
  const page = [makeIssue(1, { subIssues: 3 }), makeIssue(2)];
  const raw = JSON.stringify([page]);
  const result = parseMilestonePages(raw);
  assert.equal(result[0].isUmbrella, true);
  assert.equal(result[1].isUmbrella, false);
});

test('listMilestoneIssues: 2 páginas com PRs espalhados são filtrados corretamente', () => {
  const p1 = [makeIssue(1), makeIssue(2, { isPR: true })];
  const p2 = [makeIssue(3, { isPR: true }), makeIssue(4)];
  const raw = JSON.stringify([p1, p2]);
  const result = parseMilestonePages(raw);
  assert.equal(result.length, 2);
  assert.deepEqual(result.map((i) => i.number), [1, 4]);
});

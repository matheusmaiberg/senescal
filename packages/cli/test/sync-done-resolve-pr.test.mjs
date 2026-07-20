/**
 * test/sync-done-resolve-pr.test.mjs — Resolução <N> = issue OU PR (issue #186)
 *
 * BUG (verificado): `sync done <N>` tratava TODO <N> como número de PR
 * (`gh pr view N`). Passar o número da ISSUE — o identificador que o agente tem
 * em mãos vindo de queue/start — devolvia "PR não encontrado", mesmo o pipeline
 * conhecendo o vínculo issue↔PR. O agente então caía para `gh pr list` cru.
 *
 * FIX: resolvePrForRef resolve issue→PR pelo inverso DETERMINÍSTICO de
 * explicitLinkedIssues (closingIssuesReferences / branch issue-N); ambíguo →
 * erro com o #M sugerido; nunca ação silenciosa no PR errado. NÃO quebra N=PR.
 *
 * Puro — sem rede. Os lookups de rede são injetados (seam `deps`), então
 * mockamos o `gh pr view` (viewPr) e a busca issue→PR (listPrsForIssue).
 * Cobre o gate: N=PR, N=issue→1 PR, N=issue→0 PR, N=issue→2 PR ambíguo.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolvePrForRef, prsClosingIssue } from '../src/github/sync/done.mjs';

// Fábrica de deps: viewPr devolve o PR do mapa `prs` (N=PR) ou null; e
// listPrsForIssue devolve os candidatos do mapa `linked` (N=issue). Registra as
// chamadas p/ provar que o caminho issue→PR NÃO é tocado quando N já é um PR.
function makeDeps({ prs = {}, linked = {} } = {}) {
  const calls = { viewPr: [], listPrsForIssue: [] };
  return {
    calls,
    viewPr: (n) => { calls.viewPr.push(n); return prs[n] ?? null; },
    listPrsForIssue: (n) => { calls.listPrsForIssue.push(n); return linked[n] ?? []; },
  };
}

// ─── resolvePrForRef (o gate) ─────────────────────────────────────────────────

test('N=PR: viewPr acha → status pr; NÃO consulta issue→PR (caminho legado intacto)', () => {
  const deps = makeDeps({ prs: { 42: { number: 42, title: 'x', headRefName: 'feat/issue-7' } } });
  const r = resolvePrForRef(42, deps);
  assert.equal(r.status, 'pr');
  assert.equal(r.prNumber, 42);
  assert.equal(r.pr.number, 42);
  assert.deepEqual(deps.calls.listPrsForIssue, [], 'não deve tentar issue→PR quando N já é um PR');
});

test('N=issue → 1 PR (via closingIssuesReferences): resolve para o PR', () => {
  const deps = makeDeps({
    linked: {
      186: [{ number: 200, title: 'fix', headRefName: 'agent/issue-186', closingIssuesReferences: [{ number: 186 }] }],
    },
  });
  const r = resolvePrForRef(186, deps);
  assert.equal(r.status, 'issue');
  assert.equal(r.prNumber, 200);
  assert.equal(r.issueNumber, 186);
});

test('N=issue → 1 PR (via branch issue-N, sem closingRefs): resolve para o PR', () => {
  const deps = makeDeps({
    linked: { 186: [{ number: 201, title: 'fix', headRefName: 'agent/issue-186' }] },
  });
  const r = resolvePrForRef(186, deps);
  assert.equal(r.status, 'issue');
  assert.equal(r.prNumber, 201);
});

test('N=issue → 0 PR: not-found (issueNumber preservado p/ a mensagem)', () => {
  const deps = makeDeps({ linked: { 186: [] } });
  const r = resolvePrForRef(186, deps);
  assert.equal(r.status, 'not-found');
  assert.equal(r.issueNumber, 186);
});

test('N=issue → 2 PRs: ambíguo; candidates preservados p/ sugerir #M', () => {
  const deps = makeDeps({
    linked: {
      186: [
        { number: 200, closingIssuesReferences: [{ number: 186 }] },
        { number: 205, closingIssuesReferences: [{ number: 186 }] },
      ],
    },
  });
  const r = resolvePrForRef(186, deps);
  assert.equal(r.status, 'ambiguous');
  assert.equal(r.issueNumber, 186);
  assert.deepEqual(r.candidates.map((p) => p.number), [200, 205]);
});

test('N=issue: candidato que fecha OUTRA issue é filtrado (precisão via explicitLinkedIssues)', () => {
  // O lookup de rede pode super-incluir; o filtro puro descarta o que não fecha #186.
  const deps = makeDeps({
    linked: {
      186: [
        { number: 200, closingIssuesReferences: [{ number: 999 }] }, // fecha outra issue
        { number: 201, headRefName: 'feat/issue-1860' },              // branch parecida, N diferente
        { number: 202, closingIssuesReferences: [{ number: 186 }] },  // este sim fecha #186
      ],
    },
  });
  const r = resolvePrForRef(186, deps);
  assert.equal(r.status, 'issue');
  assert.equal(r.prNumber, 202);
});

// ─── prsClosingIssue (inverso puro reusado) ───────────────────────────────────

test('prsClosingIssue: filtra por closingRefs + fallback de branch, dedupe por número', () => {
  const cands = [
    { number: 10, closingIssuesReferences: [{ number: 5 }] },
    { number: 10, closingIssuesReferences: [{ number: 5 }] }, // duplicata
    { number: 11, closingIssuesReferences: [{ number: 6 }] }, // fecha outra
    { number: 12, headRefName: 'fix/issue-5' },               // fallback de branch
  ];
  assert.deepEqual(prsClosingIssue(5, cands).map((p) => p.number), [10, 12]);
});

test('prsClosingIssue: precedência closingRefs → branch é ignorada só quando refs vazias', () => {
  // PR com closingRefs para #7 E branch issue-5: só #7 conta (branch é fallback).
  const cands = [{ number: 20, closingIssuesReferences: [{ number: 7 }], headRefName: 'x/issue-5' }];
  assert.deepEqual(prsClosingIssue(5, cands).map((p) => p.number), []);
  assert.deepEqual(prsClosingIssue(7, cands).map((p) => p.number), [20]);
});

test('prsClosingIssue: issueNumber inválido lança (assert positivo)', () => {
  assert.throws(() => prsClosingIssue(0, []), /inteiro > 0/);
  assert.throws(() => prsClosingIssue('5', []), /inteiro > 0/);
});

test('resolvePrForRef: n inválido lança (assert positivo)', () => {
  const deps = makeDeps();
  assert.throws(() => resolvePrForRef(-1, deps), /inteiro > 0/);
});

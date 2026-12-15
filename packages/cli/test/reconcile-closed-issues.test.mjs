/**
 * test/reconcile-closed-issues.test.mjs — cura de board drift fora da janela de PRs.
 * Testa a função PURA orphanPipelineClosedIssues (sem rede). O orquestrador
 * reconcileClosedPipelineIssues é I/O (ghCli + helpers) — comportamento runtime
 * coberto por review + o gate de dry-run real (preferência E5: não mockar ghCli).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  orphanPipelineClosedIssues,
  boardDriftIssueNumbers,
  unionClosedDriftTargets,
  tryListBoardItems,
} from '../src/github/lib/reconcile.mjs';

test('orphanPipelineClosedIssues: CLOSED com pipeline:* órfã → retorna número + estado', () => {
  const issues = [
    { number: 10, title: 'a', state: 'CLOSED', labels: [{ name: 'pipeline:review' }, { name: 'bug' }] },
    { number: 11, title: 'b', state: 'CLOSED', labels: [{ name: 'bug' }] },
  ];
  assert.deepEqual(orphanPipelineClosedIssues(issues), [{ number: 10, title: 'a', pipelineState: 'review' }]);
});

test('orphanPipelineClosedIssues: casing do state é tolerado (closed/CLOSED)', () => {
  const issues = [{ number: 12, title: 'c', state: 'closed', labels: [{ name: 'pipeline:fix-1' }] }];
  assert.deepEqual(orphanPipelineClosedIssues(issues), [{ number: 12, title: 'c', pipelineState: 'fix-1' }]);
});

test('orphanPipelineClosedIssues: item não-CLOSED é ignorado (guarda defensiva)', () => {
  const issues = [{ number: 13, state: 'OPEN', labels: [{ name: 'pipeline:implementing' }] }];
  assert.deepEqual(orphanPipelineClosedIssues(issues), []);
});

test('orphanPipelineClosedIssues: item com `state` ausente/nulo é ignorado (fail-safe, não default p/ CLOSED)', () => {
  const issues = [
    { number: 16, labels: [{ name: 'pipeline:review' }] },
    { number: 17, state: null, labels: [{ name: 'pipeline:fix-1' }] },
  ];
  assert.deepEqual(orphanPipelineClosedIssues(issues), []);
});

test('orphanPipelineClosedIssues: sem labels / sem número parseável → ignorado', () => {
  assert.deepEqual(orphanPipelineClosedIssues([{ number: 14, state: 'CLOSED' }]), []);
  assert.deepEqual(orphanPipelineClosedIssues([{ state: 'CLOSED', labels: [{ name: 'pipeline:review' }] }]), []);
});

test('orphanPipelineClosedIssues: vazio/null → []', () => {
  assert.deepEqual(orphanPipelineClosedIssues([]), []);
  assert.deepEqual(orphanPipelineClosedIssues(null), []);
  assert.deepEqual(orphanPipelineClosedIssues(undefined), []);
});

test('orphanPipelineClosedIssues: title default vazio quando ausente', () => {
  const issues = [{ number: 15, state: 'CLOSED', labels: [{ name: 'pipeline:spec' }] }];
  assert.deepEqual(orphanPipelineClosedIssues(issues), [{ number: 15, title: '', pipelineState: 'spec' }]);
});

// ─── boardDriftIssueNumbers (#519: fonte B — board In Progress × CLOSED) ───

test('boardDriftIssueNumbers: In Progress + CLOSED → drift; OPEN → não', () => {
  const items = [
    { number: '#519', title: 'drift', status: 'In Progress' },
    { number: '#520', title: 'vivo', status: 'In Progress' },
    { number: '#521', title: 'já done', status: 'Done' },
  ];
  const stateOf = (n) => (n === 519 || n === 521 ? 'closed' : 'open');
  // 521 está CLOSED mas NÃO está In Progress — fora da semântica de drift.
  assert.deepEqual(boardDriftIssueNumbers(items, stateOf), [519]);
});

test('boardDriftIssueNumbers: sem status (caller já filtrou In Progress, molde partitionBoardDrift) → drift', () => {
  assert.deepEqual(boardDriftIssueNumbers([{ number: '#95' }], () => 'closed'), [95]);
  assert.deepEqual(boardDriftIssueNumbers([{ number: 95 }], () => 'CLOSED'), [95]);
});

test('boardDriftIssueNumbers: fail-open — stateOf que lança/undefined/unknown → não é drift', () => {
  const items = [{ number: '#42', status: 'In Progress' }];
  assert.deepEqual(boardDriftIssueNumbers(items, () => { throw new Error('gh falhou'); }), []);
  assert.deepEqual(boardDriftIssueNumbers(items, () => undefined), []);
  assert.deepEqual(boardDriftIssueNumbers(items, () => 'unknown'), []);
});

test('boardDriftIssueNumbers: draft/sem número parseável → não é drift e nem consulta stateOf', () => {
  let calls = 0;
  const out = boardDriftIssueNumbers([{ number: '(draft)', status: 'In Progress' }], () => { calls++; return 'closed'; });
  assert.deepEqual(out, []);
  assert.equal(calls, 0);
});

test('boardDriftIssueNumbers: número fracionário (#31.5) → não é drift e nem consulta stateOf (F3)', () => {
  let calls = 0;
  const out = boardDriftIssueNumbers([{ number: '#31.5', status: 'In Progress' }], () => { calls++; return 'closed'; });
  assert.deepEqual(out, []);
  assert.equal(calls, 0);
});

test('boardDriftIssueNumbers: dedup por número (stateOf consultado 1x por número distinto)', () => {
  let calls = 0;
  const items = [
    { number: '#7', status: 'In Progress' },
    { number: 7, status: 'In Progress' },
    { number: '#8', status: 'In Progress' },
  ];
  const out = boardDriftIssueNumbers(items, (n) => { calls++; return n === 7 ? 'closed' : 'open'; });
  assert.deepEqual(out, [7]);
  assert.equal(calls, 2);
});

test('boardDriftIssueNumbers: vazio/null → []', () => {
  assert.deepEqual(boardDriftIssueNumbers([], () => 'closed'), []);
  assert.deepEqual(boardDriftIssueNumbers(null, () => 'closed'), []);
});

// ─── unionClosedDriftTargets (#519: união A∪B deduplicada) ─────────────────

test('unionClosedDriftTargets: só board (sem label) → 1 alvo com marcador board, nunca null/undefined', () => {
  const closedIssues = [{ number: 30, title: 'fechou sem label', state: 'CLOSED', labels: [] }];
  const out = unionClosedDriftTargets([], [30], closedIssues);
  assert.equal(out.length, 1);
  assert.equal(out[0].number, 30);
  assert.equal(out[0].pipelineState, 'board');
  assert.equal(out[0].source, 'board');
  assert.equal(out[0].title, 'fechou sem label');
});

test('unionClosedDriftTargets: board-only fora da lista varrida (além do --limit) → marcador board', () => {
  const out = unionClosedDriftTargets([], [31], []);
  assert.deepEqual(out, [{ number: 31, title: '', pipelineState: 'board', source: 'board' }]);
});

test('unionClosedDriftTargets: presente nas duas fontes → 1 cura só (mantém pipelineState da label)', () => {
  const labelOrphans = [{ number: 32, title: 'a', pipelineState: 'review' }];
  const out = unionClosedDriftTargets(labelOrphans, [32], []);
  assert.equal(out.length, 1);
  assert.equal(out[0].pipelineState, 'review');
  assert.equal(out[0].source, 'both');
});

test('unionClosedDriftTargets: driftNumbers duplicado [30,30] sem label → source continua board, não both (F1)', () => {
  const out = unionClosedDriftTargets([], [30, 30], []);
  assert.deepEqual(out, [{ number: 30, title: '', pipelineState: 'board', source: 'board' }]);
});

test('unionClosedDriftTargets: label-only preservada; ordem = label primeiro, board novos depois', () => {
  const labelOrphans = orphanPipelineClosedIssues([
    { number: 40, title: 'label', state: 'CLOSED', labels: [{ name: 'pipeline:fix-1' }] },
  ]);
  const out = unionClosedDriftTargets(labelOrphans, [41, 40], []);
  assert.deepEqual(out.map((o) => o.number), [40, 41]);
  assert.deepEqual(out.map((o) => o.source), ['both', 'board']);
});

// ─── tryListBoardItems (F2: board indisponível ≠ board vazio/verificado) ────
// Fronteira: seam sem rede da decisão da fonte B. O wiring gh→flag dentro de
// reconcileClosedPipelineIssues é I/O (ghCli/listProjectItemsAsync) e fica p/
// smoke dry-run + review, como o restante da função orquestradora.

test('tryListBoardItems: listagem ok → items repassados e boardUnavailable=false', async () => {
  const items = [{ number: '#1', status: 'In Progress' }];
  const out = await tryListBoardItems(async () => items);
  assert.deepEqual(out.items, items);
  assert.equal(out.boardUnavailable, false);
});

test('tryListBoardItems: listagem lança → items=[] e boardUnavailable=true (não afirmar board verificado)', async () => {
  const out = await tryListBoardItems(async () => { throw new Error('board caiu'); });
  assert.deepEqual(out.items, []);
  assert.equal(out.boardUnavailable, true);
  assert.equal(out.error.message, 'board caiu');
});

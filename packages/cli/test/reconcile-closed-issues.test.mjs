/**
 * test/reconcile-closed-issues.test.mjs — cura de board drift fora da janela de PRs.
 * Testa a função PURA orphanPipelineClosedIssues (sem rede). O orquestrador
 * reconcileClosedPipelineIssues é I/O (ghCli + helpers) — comportamento runtime
 * coberto por review + o gate de dry-run real (preferência E5: não mockar ghCli).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orphanPipelineClosedIssues } from '../src/github/lib/reconcile.mjs';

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

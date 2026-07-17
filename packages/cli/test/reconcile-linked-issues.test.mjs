/**
 * test/reconcile-linked-issues.test.mjs — Fechamento pós-merge DETERMINÍSTICO (node --test)
 *
 * REGRESSÃO (TEMA 7 / memória `sync-done-spec-pr-closes-umbrella-subissues`):
 * `sync done` num spec-PR fechou, em cascata, sub-issues não implementadas —
 * porque o reconcile (a) casava issues por FUZZY de título e (b) fechava TODAS
 * as sub-issues OPEN da primeira issue resolvida. Esta suite trava o contrato
 * pós-fix (#162 / spec sync-fluxo-fixes f2):
 *   - SFF-010: explicitLinkedIssues é determinístico (sem fuzzy por título).
 *   - SFF-011: reconcile.mjs não contém mais caminho de fechamento de sub-issues.
 *   - SFF-012: clearPipelineState existe e remove labels pipeline:* (contrato).
 *
 * Tudo puro — sem rede. clearPipelineState é I/O puro (chama ghCli); seu
 * comportamento runtime é coberto por review manual + o guard estático abaixo
 * (preferência do playbook E5: não mockar ghCli).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { explicitLinkedIssues } from '../src/github/lib/reconcile.mjs';

const RECONCILE_SRC = fileURLToPath(new URL('../src/github/lib/reconcile.mjs', import.meta.url));
const PLAYBOOK_SRC = fileURLToPath(new URL('../src/github/lib/playbook.mjs', import.meta.url));

// ─── explicitLinkedIssues (E1 / SFF-010) ─────────────────────────────────────

test('explicitLinkedIssues: closingRefs → números na ordem', () => {
  assert.deepEqual(explicitLinkedIssues({ closingRefs: [{ number: 12 }, { number: 14 }] }), [12, 14]);
});

test('explicitLinkedIssues: sem refs, fallback no head ref issue-(N)', () => {
  assert.deepEqual(explicitLinkedIssues({ closingRefs: [], headRefName: 'feat/issue-95-x' }), [95]);
});

test('explicitLinkedIssues: branch sem padrão issue-(N) → []', () => {
  assert.deepEqual(explicitLinkedIssues({ closingRefs: [], headRefName: 'agent/sff-specs' }), []);
});

test('explicitLinkedIssues: sem refs e sem branch → []', () => {
  assert.deepEqual(explicitLinkedIssues({ closingRefs: [], headRefName: null }), []);
  assert.deepEqual(explicitLinkedIssues({ closingRefs: [] }), []);
});

test('explicitLinkedIssues: dedupe refs repetidas', () => {
  assert.deepEqual(explicitLinkedIssues({ closingRefs: [{ number: 12 }, { number: 12 }] }), [12]);
});

test('explicitLinkedIssues: refs sem number são ignoradas', () => {
  assert.deepEqual(explicitLinkedIssues({ closingRefs: [{}, { number: 7 }] }), [7]);
});

// ─── Regressão do FUZZY por título (SFF-010 / D-07) ───────────────────────────

test('REGRESSÃO fuzzy: explicitLinkedIssues NÃO recebe título (arity 1 — prova por construção)', () => {
  // A assinatura tem 1 parâmetro (o objeto {closingRefs, headRefName}). Título do
  // PR nunca entra — o bug original casava substring do título no board.
  assert.equal(explicitLinkedIssues.length, 1);
});

test('REGRESSÃO fuzzy: mesmo um título "similar" não tem efeito (só closingRefs/branch importam)', () => {
  // Qualquer "título" seria um 2º arg — ignorado. Só o objeto conta.
  const nums = explicitLinkedIssues({ closingRefs: [{ number: 33 }], headRefName: 'fix/issue-33' }, 'qualquer título similar a uma issue');
  assert.deepEqual(nums, [33]);
});

// ─── Invariante da CASCATA de sub-issues (SFF-011) ────────────────────────────

test('INVARIANTE cascata: reconcile.mjs não fecha sub-issues nem usa fuzzy (guard estático)', () => {
  const src = readFileSync(RECONCILE_SRC, 'utf8');
  // A cascata original dependia de findIssue (fuzzy por título) + execGraphQLSubIssues
  // (fechava TODAS as sub-issues OPEN da primeira issue resolvida). Nenhum dos dois
  // pode voltar — e nada de "subIssues" no caminho de código.
  assert.doesNotMatch(src, /\bfindIssue\b/, 'findIssue (fuzzy por título) foi removido');
  assert.doesNotMatch(src, /execGraphQLSubIssues/, 'execGraphQLSubIssues (cascata de sub-issues) foi removido');
  assert.doesNotMatch(src, /subIssues/, 'reconcile.mjs não referencia subIssues (sem caminho de cascata)');
  // Caminho determinístico PRESENTE: só o que Closes/Fixes/Resolves #N referencia é fechado.
  assert.match(src, /explicitLinkedIssues/, 'caminho determinístico (explicitLinkedIssues) presente');
});

// ─── clearPipelineState — contrato (SFF-012 / D-04) ───────────────────────────

test('CONTRATO clearPipelineState: exportada, remove pipeline:* via DELETE, retorna removed', () => {
  const src = readFileSync(PLAYBOOK_SRC, 'utf8');
  assert.match(src, /export function clearPipelineState\s*\(/, 'clearPipelineState exportada em playbook.mjs');
  // Filtra labels pipeline:* e delega a remoção ao helper removePipelineLabel
  // (DRY pós-review-c1: o DELETE vive em removePipelineLabel, compartilhado com
  // setPipelineState) — estado terminal, sem criar pipeline:done.
  const fn = src.match(/export function clearPipelineState[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(fn, /startsWith\(['"]pipeline:/, 'filtra labels pipeline:*');
  assert.match(fn, /removePipelineLabel/, 'remove pipeline:* via helper removePipelineLabel (DELETE compartilhado — DRY)');
  assert.match(fn, /removed:\s*targets/, 'retorna { removed: targets }');
});

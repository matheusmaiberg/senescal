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

test('explicitLinkedIssues: sem refs, fallback no head ref issue-(N) — GATED por keyword no corpo (#188)', () => {
  // Sem bodyText (nem forceClose), o branch-fallback fica cego por padrão: NÃO move.
  assert.deepEqual(explicitLinkedIssues({ closingRefs: [], headRefName: 'feat/issue-95-x' }), []);
  // Com "Closes #95" no corpo, o gate abre e o branch-fallback move.
  assert.deepEqual(
    explicitLinkedIssues({ closingRefs: [], headRefName: 'feat/issue-95-x', bodyText: 'Closes #95' }),
    [95],
  );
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

// ─── Gate por keyword do corpo no branch-fallback (issue #188) ────────────────
//
// O fallback por nome de branch (issue-N) só deve tratar N como issue-a-mover
// quando o CORPO do PR tem keyword de fechamento (Closes|Fixes|Resolves #N,
// case-insensitive, ancorado ao N exato). Refs/Part of/menção nua NUNCA movem.
// `--closes` força o branch-fallback cego; `--no-close` suprime.

test('#188.1: só Closes em closingRefs (sem branch-fallback envolvido) → [12]', () => {
  assert.deepEqual(explicitLinkedIssues({ closingRefs: [{ number: 12 }] }), [12]);
});

test('#188.2: Refs no corpo + branch issue-95 → [] (coração do bug)', () => {
  assert.deepEqual(
    explicitLinkedIssues({ closingRefs: [], headRefName: 'feat/issue-95', bodyText: 'Refs #95' }),
    [],
  );
});

test('#188.3: Closes no corpo + branch issue-95 → [95]', () => {
  assert.deepEqual(
    explicitLinkedIssues({ closingRefs: [], headRefName: 'feat/issue-95', bodyText: 'Closes #95' }),
    [95],
  );
});

test('#188.4: Closes #42 no corpo + branch issue-43 (Refs #43 também no corpo) → [] (não casa #43)', () => {
  assert.deepEqual(
    explicitLinkedIssues({
      closingRefs: [],
      headRefName: 'x/issue-43',
      bodyText: 'Closes #42\nRefs #43',
    }),
    [],
  );
});

test('#188.5: --no-close suprime mesmo com Closes #95 no corpo → []', () => {
  assert.deepEqual(
    explicitLinkedIssues({
      closingRefs: [],
      headRefName: 'feat/issue-95',
      bodyText: 'Closes #95',
      forceClose: false,
    }),
    [],
  );
});

test('#188.6: --closes força o branch-fallback cego mesmo só com Refs #95 no corpo → [95]', () => {
  assert.deepEqual(
    explicitLinkedIssues({
      closingRefs: [],
      headRefName: 'feat/issue-95',
      bodyText: 'Refs #95',
      forceClose: true,
    }),
    [95],
  );
});

test('#188.7: ancoragem do N exato — branch issue-4 vs "Closes #42" → []; branch issue-42 vs "Closes #420" → []', () => {
  assert.deepEqual(
    explicitLinkedIssues({ closingRefs: [], headRefName: 'x/issue-4', bodyText: 'Closes #42' }),
    [],
  );
  assert.deepEqual(
    explicitLinkedIssues({ closingRefs: [], headRefName: 'x/issue-42', bodyText: 'Closes #420' }),
    [],
  );
});

test('#188: keyword variantes (fix/fixed/resolve/resolved) — case-insensitive', () => {
  assert.deepEqual(
    explicitLinkedIssues({ closingRefs: [], headRefName: 'x/issue-7', bodyText: 'fixed #7' }),
    [7],
  );
  assert.deepEqual(
    explicitLinkedIssues({ closingRefs: [], headRefName: 'x/issue-8', bodyText: 'RESOLVES #8' }),
    [8],
  );
  assert.deepEqual(
    explicitLinkedIssues({ closingRefs: [], headRefName: 'x/issue-9', bodyText: 'fix: #9' }),
    [9],
  );
});

test('#188: forceClose inválido lança erro (contrato explícito)', () => {
  assert.throws(() => explicitLinkedIssues({ closingRefs: [], forceClose: 'yes' }));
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

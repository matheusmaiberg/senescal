/**
 * Testes da detecção de marcadores de conflito no diff do PR
 * (src/github/lib/conflict-markers.mjs) — Camada 2 do gate de merge.
 *
 * Garante que o scan só flaggeia marcadores INTRODUCIDOS pelo PR (linhas `+`),
 * ignorando contexto/removidos/cabeçalho — evitando falso-positivo de marcadores
 * pré-existentes na base. Fixtures usam '\n' escapado para o próprio teste não
 * ter `<<<<<<<` no início de linha (que o hook de pre-commit flaggaria).
 *
 * Rodar: node --test packages/cli/test/conflict-markers.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { scanDiffForConflictMarkers } from '../src/github/lib/conflict-markers.mjs';

// ── linhas adicionadas com marcador → detectadas ─────────────────────────────

test('linha adicionada com <<<<<<< é detectada', () => {
  const diff = 'diff --git a/f b/f\n+const a = 1;\n+<<<<<<< HEAD\n+const b = 2;\n';
  const hits = scanDiffForConflictMarkers(diff);
  assert.equal(hits.length, 1);
  assert.match(hits[0].text, /<<<<<<< HEAD/);
});

test('linha adicionada com >>>>>>> é detectada', () => {
  const diff = '+x\n+>>>>>>> feature/y\n';
  const hits = scanDiffForConflictMarkers(diff);
  assert.equal(hits.length, 1);
});

test('marcador diff3 ||||||| adicionado é detectado', () => {
  assert.equal(scanDiffForConflictMarkers('+||||||| base\n').length, 1);
});

// ── NÃO deve flaggear (contexto, removidas, cabeçalho) ────────────────────────

test('marcador em linha de CONTEXTO (espaço) NÃO conta', () => {
  const diff = '+ok\n <<<<<<< HEAD\n+ok2\n'; // ` ` prefix = contexto da base
  assert.equal(scanDiffForConflictMarkers(diff).length, 0);
});

test('marcador em linha REMOVIDA (-) NÃO conta', () => {
  const diff = '-<<<<<<< HEAD\n+clean\n'; // removido pelo PR = bom sinal
  assert.equal(scanDiffForConflictMarkers(diff).length, 0);
});

test('cabeçalho de arquivo +++ NÃO é marcador', () => {
  const diff = 'diff --git a/f b/f\n+++ b/f\n+<<<<<<< HEAD\n';
  // só a linha `+<<<<<<<` conta; `+++ b/f` não.
  assert.equal(scanDiffForConflictMarkers(diff).length, 1);
});

test('8 < numa linha adicionada (não é marcador) é ignorado', () => {
  assert.equal(scanDiffForConflictMarkers('+<<<<<<<<\n').length, 0);
});

// ── diff limpo / entrada vazia ────────────────────────────────────────────────

test('diff sem marcadores → vazio', () => {
  const diff = 'diff --git a/f b/f\n+const a = 1;\n+const b = 2;\n';
  assert.deepEqual(scanDiffForConflictMarkers(diff), []);
});

test('input nulo/vazio → vazio (não lança)', () => {
  assert.deepEqual(scanDiffForConflictMarkers(''), []);
  assert.deepEqual(scanDiffForConflictMarkers(null), []);
  assert.deepEqual(scanDiffForConflictMarkers(undefined), []);
});

// ── cenário real da regressão ─────────────────────────────────────────────────

test('trecho do incidente (import duplicado adicionado) é detectado', () => {
  // Espelha o que o PR #102 introduziu em sync/pr.mjs (marcadores commitados).
  const diff = "+import { x } from 'a';\n+<<<<<<< HEAD\n+import { buildSpecChecklist } from '../../lib/spec-to-pr.mjs';\n+=======\n+>>>>>>> master\n";
  const hits = scanDiffForConflictMarkers(diff);
  // bookends <<<<<<< e >>>>>>> contam; ======= não (omitido por design).
  assert.equal(hits.length, 2);
});

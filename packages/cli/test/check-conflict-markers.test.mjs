/**
 * Testes da detecção pura de marcadores de conflito (hooks/check-conflict-markers.mjs).
 *
 * Cobre a regressão de 2026-07 (PRs #102→#107 com marcadores commitados) e os
 * falso-positivos que o gate deve EVITAR: régua setext de Markdown isolada,
 * sequências longas (8 `<`), e separador `=======` sem bookend.
 *
 * IMPORTANTE: todos os fixtures usam '\n' escapado (não template literals) para
 * que o próprio arquivo de teste não tenha `<<<<<<<` no início de linha — senão
 * o check-conflict-markers bloquearia o commit deste teste.
 *
 * Rodar: node --test packages/cli/test/check-conflict-markers.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { findConflictMarkers } from '../hooks/check-conflict-markers.mjs';

// ── sem marcadores → vazio ────────────────────────────────────────────────────

test('conteúdo limpo → nenhum marcador', () => {
  assert.deepEqual(findConflictMarkers('const x = 1;\nconsole.log(x);\n'), []);
});

test('régua setext de Markdown isolada NÃO é marcador', () => {
  // `=======` (7 =) sem bookend é régua H2 legítima — não deve flaggear.
  assert.deepEqual(findConflictMarkers('Título\n=======\n\nTexto\n'), []);
});

test('8 `<` (não é marcador) — bookend tem exatamente 7', () => {
  assert.deepEqual(findConflictMarkers('<<<<<<<<\n'), []);
});

test('input nulo/vazio → vazio (não lança)', () => {
  assert.deepEqual(findConflictMarkers(''), []);
  assert.deepEqual(findConflictMarkers(null), []);
  assert.deepEqual(findConflictMarkers(undefined), []);
});

// ── bookends detectados ───────────────────────────────────────────────────────

test('bookend de início <<<<<<< é detectado na linha certa', () => {
  const hits = findConflictMarkers('a\n<<<<<<< HEAD\nb\n');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 2);
  assert.match(hits[0].text, /<<<<<<< HEAD/);
});

test('bookend de fim >>>>>>> é detectado', () => {
  const hits = findConflictMarkers('x\n>>>>>>> feature/x\n');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 2);
});

test('marcador diff3 ||||||| (base) é detectado', () => {
  const hits = findConflictMarkers('a\n||||||| base\nb\n');
  assert.equal(hits.length, 1);
});

test('bookend sem label (só os 7 chars) é detectado', () => {
  // git às vezes emite `<<<<<<<` sem ref após edição manual.
  assert.equal(findConflictMarkers('<<<<<<<\n').length, 1);
});

// ── bloco de conflito completo ───────────────────────────────────────────────

test('conflito completo (4 marcadores) — todos reportados e ordenados por linha', () => {
  const src = 'const a = 1;\n<<<<<<< HEAD\nconst a = 1;\n||||||| base\nconst a = 0;\n=======\nconst a = 2;\n>>>>>>> feat\n';
  const hits = findConflictMarkers(src);
  assert.equal(hits.length, 4);
  // Ordenado por linha crescente.
  const lines = hits.map((h) => h.line);
  assert.deepEqual(lines, [...lines].sort((a, b) => a - b));
  // Inclui o separador ======= (gated: há bookends).
  assert.ok(hits.some((h) => h.text.startsWith('=======')));
});

test('separador ======= SÓ conta quando há bookend no mesmo arquivo', () => {
  // Sem bookend → não flaggea (evita falso-positivo em régua .md).
  assert.equal(findConflictMarkers('=======\n').length, 0);
  // Com bookend → conta.
  assert.ok(findConflictMarkers('<<<<<<< H\n=======\n').length >= 2);
});

// ── cenário real da regressão: trecho do sync/pr.mjs histórico ────────────────

test('trecho real do incidente (import duplicado) é detectado', () => {
  // Espelha o que estava commitado em b55eff6 (#102)→#107 antes do fix do #109.
  const src = "import { x } from 'a';\n<<<<<<< HEAD\nimport { buildSpecChecklist } from '../../lib/spec-to-pr.mjs';\n=======\n>>>>>>> master\n";
  const hits = findConflictMarkers(src);
  assert.equal(hits.length, 3);
});

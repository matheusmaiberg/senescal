/**
 * test/why-context.test.mjs — Bloco "Porquê" do rehydrate (issue #32)
 *
 * Testa: extractSection (lib/playbook.mjs); firstSentence (lib/text.mjs);
 * buildWhyBlock (check/queue.mjs).
 * Zero rede — funções puramente determinísticas.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { extractSection } from '../src/github/lib/playbook.mjs';
import { firstSentence } from '../src/github/lib/text.mjs';
import { buildWhyBlock } from '../src/github/check/queue.mjs';

// ─── extractSection ──────────────────────────────────────────────────────────

test('extractSection: encontra ## Objetivo e retorna o texto até o próximo heading', () => {
  const body = [
    '## Objetivo',
    '',
    'Texto do objetivo aqui.',
    'Segunda linha do objetivo.',
    '',
    '## Estado atual',
    'Outro conteúdo.',
  ].join('\n');
  const result = extractSection(body, ['Objetivo']);
  assert.deepEqual(result, {
    heading: 'Objetivo',
    text: 'Texto do objetivo aqui.\nSegunda linha do objetivo.',
  });
});

test('extractSection: aceita prefixo antes do nome ("## 🎯 Objetivo")', () => {
  const body = '## 🎯 Objetivo\n\nConteúdo do objetivo.\n\n## Estado atual\nx';
  const result = extractSection(body, ['Objetivo']);
  assert.equal(result.heading, 'Objetivo');
  assert.equal(result.text, 'Conteúdo do objetivo.');
});

test('extractSection: heading nível 3 (### Objetivo) também aceito', () => {
  const body = '### Objetivo\n\nConteúdo nível 3.\n\n## Estado atual\nx';
  const result = extractSection(body, ['Objetivo']);
  assert.equal(result.heading, 'Objetivo');
  assert.equal(result.text, 'Conteúdo nível 3.');
});

test('extractSection: fallback na ordem — body só com ## Contexto retorna heading Contexto', () => {
  const body = '## Contexto\n\nConteúdo de contexto.\n\n## Arquivos\nx';
  const result = extractSection(body, ['Objetivo', 'Contexto']);
  assert.equal(result.heading, 'Contexto');
  assert.equal(result.text, 'Conteúdo de contexto.');
});

test('extractSection: para em fence de código', () => {
  const body = [
    '## Objetivo',
    '',
    'Texto antes do fence.',
    '```js',
    'const x = 1;',
    '```',
    'Texto depois (não deve entrar).',
  ].join('\n');
  const result = extractSection(body, ['Objetivo']);
  assert.equal(result.text, 'Texto antes do fence.');
});

test('extractSection: seção presente mas VAZIA → tenta o próximo heading da lista', () => {
  const body = '## Objetivo\n\n## Contexto\n\nConteúdo real de contexto.\n\n## Arquivos\nx';
  const result = extractSection(body, ['Objetivo', 'Contexto']);
  assert.equal(result.heading, 'Contexto');
  assert.equal(result.text, 'Conteúdo real de contexto.');
});

test('extractSection: todas vazias/ausentes → null', () => {
  const body = '## Objetivo\n\n## Contexto\n\n## Arquivos\nx';
  const result = extractSection(body, ['Objetivo', 'Contexto']);
  assert.equal(result, null);
});

test('extractSection: body null/sem headings → null', () => {
  assert.equal(extractSection(null, ['Objetivo']), null);
  assert.equal(extractSection(undefined, ['Objetivo']), null);
  assert.equal(extractSection('texto qualquer sem headings', ['Objetivo']), null);
});

// ─── firstSentence ────────────────────────────────────────────────────────────

test('firstSentence: corta na primeira pontuação de frase seguida de espaço', () => {
  assert.equal(firstSentence('Primeira frase. Segunda frase.'), 'Primeira frase.');
  assert.equal(firstSentence('Uma pergunta? Outra coisa.'), 'Uma pergunta?');
  assert.equal(firstSentence('Uma exclamação! Depois mais.'), 'Uma exclamação!');
});

test('firstSentence: sem pontuação de frase → texto inteiro truncado', () => {
  assert.equal(firstSentence('texto sem pontuação de frase'), 'texto sem pontuação de frase');
});

test('firstSentence: pontuação no fim da string (sem espaço depois) também corta', () => {
  assert.equal(firstSentence('Frase única.'), 'Frase única.');
});

test('firstSentence: >120 chars trunca em 120 terminando em …', () => {
  const long = 'A'.repeat(150) + ' sem pontuação';
  const result = firstSentence(long);
  assert.equal(result.length, 120);
  assert.ok(result.endsWith('…'));
});

test('firstSentence: [txt](url) vira txt', () => {
  assert.equal(firstSentence('Veja [este link](https://example.com) para detalhes.'), 'Veja este link para detalhes.');
});

test('firstSentence: asteriscos/backticks/"> " removidos', () => {
  assert.equal(firstSentence('> **negrito** e `código inline` aqui.'), 'negrito e código inline aqui.');
});

test('firstSentence: multilinha achatada em 1 linha', () => {
  const text = 'Primeira linha\nsegunda linha\nterceira linha.';
  assert.equal(firstSentence(text), 'Primeira linha segunda linha terceira linha.');
});

test('firstSentence: null/vazio → string vazia', () => {
  assert.equal(firstSentence(null), '');
  assert.equal(firstSentence(undefined), '');
  assert.equal(firstSentence(''), '');
  assert.equal(firstSentence('   '), '');
});

// ─── buildWhyBlock ────────────────────────────────────────────────────────────

const OBJ = (text) => `## Objetivo\n\n${text}`;

test('buildWhyBlock: próxima in-format → linha exata "próxima #N \\"título\\" — <excerpt>"', () => {
  const next = { number: 34, title: 'algum título de issue', body: OBJ('Adicionar ao check queue um bloco opt-in com o objetivo.') };
  const result = buildWhyBlock({ next, closed: [], n: 2 });
  assert.equal(result.lines[0], 'próxima #34 "algum título de issue" — Adicionar ao check queue um bloco opt-in com o objetivo.');
  assert.equal(result.warns.length, 0);
});

test('buildWhyBlock: próxima fora do padrão → linha com aviso + 1 warn', () => {
  const next = { number: 34, title: 'issue sem playbook', body: 'corpo qualquer sem heading' };
  const result = buildWhyBlock({ next, closed: [], n: 2 });
  assert.equal(result.lines[0], 'próxima #34 "issue sem playbook" — (sem ## Objetivo/## Contexto)');
  assert.equal(result.warns.length, 1);
  assert.match(result.warns[0], /#34 fora do padrão playbook/);
});

test('buildWhyBlock: fechadas ordenadas por closedAt desc (input desordenado)', () => {
  const closed = [
    { number: 10, title: 'mais antiga', body: OBJ('Objetivo antigo.'), closedAt: '2026-01-01T00:00:00Z' },
    { number: 12, title: 'mais recente', body: OBJ('Objetivo recente.'), closedAt: '2026-03-01T00:00:00Z' },
    { number: 11, title: 'meio termo', body: OBJ('Objetivo meio.'), closedAt: '2026-02-01T00:00:00Z' },
  ];
  const result = buildWhyBlock({ next: null, closed, n: 3 });
  assert.equal(result.lines[0], 'fechada #12 "mais recente" — Objetivo recente.');
  assert.equal(result.lines[1], 'fechada #11 "meio termo" — Objetivo meio.');
  assert.equal(result.lines[2], 'fechada #10 "mais antiga" — Objetivo antigo.');
});

test('buildWhyBlock: skip-forward — fechada mais recente fora do padrão é PULADA (warn), a próxima in-format entra no lugar', () => {
  const closed = [
    { number: 20, title: 'fora do padrão', body: 'sem heading nenhum', closedAt: '2026-03-01T00:00:00Z' },
    { number: 19, title: 'in-format', body: OBJ('Objetivo válido.'), closedAt: '2026-02-01T00:00:00Z' },
  ];
  const result = buildWhyBlock({ next: null, closed, n: 1 });
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0], 'fechada #19 "in-format" — Objetivo válido.');
  assert.equal(result.warns.length, 1);
  assert.match(result.warns[0], /#20 fora do padrão.*pulada/);
});

test('buildWhyBlock: esgotou in-format → completa com título só (sem " — ")', () => {
  const closed = [
    { number: 21, title: 'sem playbook A', body: 'texto qualquer', closedAt: '2026-03-01T00:00:00Z' },
    { number: 22, title: 'sem playbook B', body: 'outro texto', closedAt: '2026-02-01T00:00:00Z' },
  ];
  const result = buildWhyBlock({ next: null, closed, n: 2 });
  assert.equal(result.lines.length, 2);
  assert.equal(result.lines[0], 'fechada #21 "sem playbook A"');
  assert.equal(result.lines[1], 'fechada #22 "sem playbook B"');
  assert.ok(!result.lines[0].includes(' — '));
  assert.ok(!result.lines[1].includes(' — '));
  assert.equal(result.warns.length, 2);
});

test('buildWhyBlock: n: 0 → só a linha da próxima', () => {
  const next = { number: 34, title: 'próxima', body: OBJ('Objetivo da próxima.') };
  const closed = [{ number: 10, title: 'fechada qualquer', body: OBJ('Objetivo fechado.'), closedAt: '2026-01-01T00:00:00Z' }];
  const result = buildWhyBlock({ next, closed, n: 0 });
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0], 'próxima #34 "próxima" — Objetivo da próxima.');
});

test('buildWhyBlock: next null + closed [] → { lines: [], warns: [] }', () => {
  const result = buildWhyBlock({ next: null, closed: [], n: 2 });
  assert.deepEqual(result, { lines: [], warns: [] });
});

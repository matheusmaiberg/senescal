/**
 * test/markers.test.mjs — util canônico de marcador (github/lib/markers.mjs)
 *
 * Testa: buildMarker, markerRegex, parseMarker, hasMarker.
 * Zero rede — markers.mjs é 100% puro.
 *
 * Cobertura obrigatória (TG-01/E5):
 *  - Os 3 formatos on-disk atuais (journal / review / spec) continuam
 *    byte-idênticos e reconhecíveis (compat, zero migração de dados).
 *  - Regressão view≠view-layer (comparação de valor de atributo é exata,
 *    nunca por prefixo/regex).
 *  - Metacaractere em valor de atributo (ex.: feature "c++") não crasha e
 *    não gera match espúrio.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildMarker, markerRegex, parseMarker, hasMarker } from '../src/github/lib/markers.mjs';

// ─── buildMarker ──────────────────────────────────────────────────────────────

test('buildMarker: journal — sem token, sem attrs', () => {
  assert.equal(buildMarker('journal'), '<!-- prismanage:journal -->');
});

test('buildMarker: journal — objeto de opts vazio produz o mesmo literal', () => {
  assert.equal(buildMarker('journal', {}), '<!-- prismanage:journal -->');
});

test('buildMarker: review — token cru "c<N>" preservado', () => {
  assert.equal(buildMarker('review', { token: 'c1' }), '<!-- prismanage:review c1 -->');
  assert.equal(buildMarker('review', { token: 'c42' }), '<!-- prismanage:review c42 -->');
});

test('buildMarker: review — token pode ser construído via template (uso real do chamador)', () => {
  const cycle = 3;
  assert.equal(buildMarker('review', { token: `c${cycle}` }), '<!-- prismanage:review c3 -->');
});

test('buildMarker: spec — role=parent (issue pai)', () => {
  assert.equal(
    buildMarker('spec', { attrs: { spec: 'view-layer', role: 'parent' } }),
    '<!-- prismanage:spec spec=view-layer role=parent -->',
  );
});

test('buildMarker: spec — tg=TG-NN (sub-issue de grupo)', () => {
  assert.equal(
    buildMarker('spec', { attrs: { spec: 'view-layer', tg: 'TG-01' } }),
    '<!-- prismanage:spec spec=view-layer tg=TG-01 -->',
  );
});

test('buildMarker: spec — role=sub (sub-issue genérica)', () => {
  assert.equal(
    buildMarker('spec', { attrs: { spec: 'view-layer', role: 'sub' } }),
    '<!-- prismanage:spec spec=view-layer role=sub -->',
  );
});

test('buildMarker: attrs preserva a ORDEM de inserção (spec= sempre primeiro)', () => {
  // Ordem trocada no objeto de entrada não deve alterar o literal — o chamador
  // (issues-from-spec.mjs) sempre insere spec primeiro; aqui garantimos que
  // buildMarker respeita a ordem dada, não reordena por conta própria.
  const attrs = {};
  attrs.spec = 'foo';
  attrs.role = 'parent';
  assert.equal(buildMarker('spec', { attrs }), '<!-- prismanage:spec spec=foo role=parent -->');
});

test('buildMarker: determinístico (mesmo input → mesmo output)', () => {
  const args = ['spec', { attrs: { spec: 'x', tg: 'TG-02' } }];
  assert.equal(buildMarker(...args), buildMarker(...args));
});

// ─── markerRegex ──────────────────────────────────────────────────────────────

test('markerRegex: sem token casa qualquer marcador do namespace', () => {
  const re = markerRegex('spec');
  assert.ok(re.test('<!-- prismanage:spec spec=foo role=parent -->'));
  assert.ok(re.test('<!-- prismanage:spec spec=foo tg=TG-01 -->'));
});

test('markerRegex: com token casa SOMENTE o token exato', () => {
  const re = markerRegex('review', { token: 'c1' });
  assert.ok(re.test('<!-- prismanage:review c1 -->'));
  assert.ok(!re.test('<!-- prismanage:review c10 -->'));
  assert.ok(!re.test('<!-- prismanage:review c1x -->'));
  assert.ok(!re.test('<!-- prismanage:review c2 -->'));
});

test('markerRegex: namespace não casa por prefixo (review vs reviewer)', () => {
  const re = markerRegex('review');
  assert.ok(!re.test('<!-- prismanage:reviewer c1 -->'));
});

test('markerRegex: token com metacaractere de regex é escapado (não crasha, casa literal)', () => {
  const re = markerRegex('review', { token: 'c1)' });
  assert.doesNotThrow(() => re.test('qualquer coisa'));
  assert.ok(re.test('<!-- prismanage:review c1) -->'));
  assert.ok(!re.test('<!-- prismanage:review c11 -->'));
});

// ─── parseMarker ──────────────────────────────────────────────────────────────

test('parseMarker: journal — sem token/attrs', () => {
  const parsed = parseMarker('journal', '<!-- prismanage:journal -->');
  assert.ok(parsed);
  assert.equal(parsed.namespace, 'journal');
  assert.equal(parsed.token, null);
  assert.deepEqual(parsed.tokens, []);
  assert.deepEqual(parsed.attrs, {});
  assert.equal(parsed.raw, '');
});

test('parseMarker: review — token cru extraído', () => {
  const parsed = parseMarker('review', '<!-- prismanage:review c7 -->');
  assert.ok(parsed);
  assert.equal(parsed.token, 'c7');
  assert.deepEqual(parsed.tokens, ['c7']);
  assert.deepEqual(parsed.attrs, {});
});

test('parseMarker: spec — role=parent extraído em attrs', () => {
  const parsed = parseMarker('spec', '<!-- prismanage:spec spec=view-layer role=parent -->');
  assert.ok(parsed);
  assert.deepEqual(parsed.attrs, { spec: 'view-layer', role: 'parent' });
});

test('parseMarker: spec — tg=TG-01 extraído em attrs', () => {
  const parsed = parseMarker('spec', '<!-- prismanage:spec spec=view-layer tg=TG-01 -->');
  assert.ok(parsed);
  assert.deepEqual(parsed.attrs, { spec: 'view-layer', tg: 'TG-01' });
});

test('parseMarker: spec — role=sub extraído em attrs', () => {
  const parsed = parseMarker('spec', '<!-- prismanage:spec spec=view-layer role=sub -->');
  assert.ok(parsed);
  assert.deepEqual(parsed.attrs, { spec: 'view-layer', role: 'sub' });
});

test('parseMarker: acha o marcador em qualquer posição do body', () => {
  const body = `## Header\n\nTexto antes.\n<!-- prismanage:spec spec=foo role=parent -->\n\nTexto depois.`;
  const parsed = parseMarker('spec', body);
  assert.ok(parsed);
  assert.equal(parsed.attrs.spec, 'foo');
});

test('parseMarker: retorna null quando não há marcador do namespace', () => {
  assert.equal(parseMarker('spec', 'body qualquer sem marker'), null);
  assert.equal(parseMarker('spec', ''), null);
});

test('parseMarker: retorna null para body undefined/null (fail-safe, sem crash)', () => {
  assert.equal(parseMarker('spec', undefined), null);
  assert.equal(parseMarker('spec', null), null);
});

test('parseMarker: não confunde namespaces diferentes no mesmo body', () => {
  const body = [
    '<!-- prismanage:journal -->',
    '<!-- prismanage:spec spec=foo role=parent -->',
  ].join('\n');
  const journal = parseMarker('journal', body);
  const spec = parseMarker('spec', body);
  assert.ok(journal);
  assert.deepEqual(journal.attrs, {});
  assert.ok(spec);
  assert.equal(spec.attrs.spec, 'foo');
});

// ─── hasMarker ────────────────────────────────────────────────────────────────

test('hasMarker: journal — presença simples', () => {
  assert.equal(hasMarker('journal', '<!-- prismanage:journal -->'), true);
  assert.equal(hasMarker('journal', 'texto antes\n<!-- prismanage:journal -->\ntexto depois'), true);
  assert.equal(hasMarker('journal', 'sem marker nenhum'), false);
});

test('hasMarker: retorna false para body vazio/undefined/null (compat com hasJournalMarker)', () => {
  assert.equal(hasMarker('journal', ''), false);
  assert.equal(hasMarker('journal', undefined), false);
  assert.equal(hasMarker('journal', null), false);
});

test('hasMarker: review com token exato', () => {
  const body = '## 🔍 Review c1 — pr-reviewer · opus — approve\n<!-- prismanage:review c1 -->\n\nfindings';
  assert.equal(hasMarker('review', body, { token: 'c1' }), true);
  assert.equal(hasMarker('review', body, { token: 'c2' }), false);
});

test('hasMarker: spec sem token — presença de QUALQUER marcador do namespace', () => {
  assert.equal(hasMarker('spec', '<!-- prismanage:spec spec=foo role=parent -->'), true);
  assert.equal(hasMarker('spec', '<!-- prismanage:review c1 -->'), false);
});

// ─── Regressão: view≠view-layer (comparação de valor é EXATA, nunca por prefixo) ─

test('regressão: feature "view" NÃO casa marcador da feature "view-layer"', () => {
  const body = '<!-- prismanage:spec spec=view-layer role=parent -->';
  const parsed = parseMarker('spec', body);
  assert.ok(parsed);
  assert.notEqual(parsed.attrs.spec.toLowerCase(), 'view');
  assert.equal(parsed.attrs.spec.toLowerCase(), 'view-layer');
});

test('regressão: feature "view-layer" casa seu próprio marcador', () => {
  const body = '<!-- prismanage:spec spec=view-layer role=parent -->';
  const parsed = parseMarker('spec', body);
  assert.equal(parsed.attrs.spec.toLowerCase(), 'view-layer'.toLowerCase());
});

// ─── Metacaractere em valor de atributo (feature "c++") não crasha nem casa espúrio ─

test('metachar: feature "c++" — buildMarker produz literal correto sem crashar', () => {
  assert.doesNotThrow(() => buildMarker('spec', { attrs: { spec: 'c++', role: 'parent' } }));
  assert.equal(
    buildMarker('spec', { attrs: { spec: 'c++', role: 'parent' } }),
    '<!-- prismanage:spec spec=c++ role=parent -->',
  );
});

test('metachar: feature "c++" — parseMarker extrai o valor exato sem crashar', () => {
  const body = '<!-- prismanage:spec spec=c++ role=parent -->';
  assert.doesNotThrow(() => parseMarker('spec', body));
  const parsed = parseMarker('spec', body);
  assert.equal(parsed.attrs.spec, 'c++');
});

test('metachar: feature "c++" não casa espuriamente contra feature "c" (comparação exata)', () => {
  const body = '<!-- prismanage:spec spec=c++ role=parent -->';
  const parsed = parseMarker('spec', body);
  assert.notEqual(parsed.attrs.spec, 'c');
  assert.equal(parsed.attrs.spec, 'c++');
});

test('metachar: outros caracteres de regex em valor (ex.: "a.b*c") não crasham', () => {
  const feature = 'a.b*c(d)[e]';
  const marker = buildMarker('spec', { attrs: { spec: feature, role: 'parent' } });
  assert.doesNotThrow(() => parseMarker('spec', marker));
  const parsed = parseMarker('spec', marker);
  assert.equal(parsed.attrs.spec, feature);
});

// ─── Compat: os 3 formatos on-disk atuais continuam reconhecíveis ─────────────

test('compat on-disk: journal — literal exato de journal.mjs anterior à extração', () => {
  const literal = '<!-- prismanage:journal -->';
  assert.equal(buildMarker('journal'), literal);
  assert.equal(hasMarker('journal', literal), true);
});

test('compat on-disk: review — literal exato de review.mjs anterior à extração', () => {
  const literal = '<!-- prismanage:review c1 -->';
  assert.equal(buildMarker('review', { token: 'c1' }), literal);
  const parsed = parseMarker('review', literal);
  assert.equal(parsed.token, 'c1');
});

test('compat on-disk: spec role=parent — literal exato de issues-from-spec.mjs anterior à extração', () => {
  const literal = '<!-- prismanage:spec spec=context-layer role=parent -->';
  assert.equal(buildMarker('spec', { attrs: { spec: 'context-layer', role: 'parent' } }), literal);
  const parsed = parseMarker('spec', literal);
  assert.equal(parsed.attrs.spec, 'context-layer');
  assert.equal(parsed.attrs.role, 'parent');
});

test('compat on-disk: spec tg=TG-NN — literal exato de issues-from-spec.mjs anterior à extração', () => {
  const literal = '<!-- prismanage:spec spec=context-layer tg=TG-01 -->';
  assert.equal(buildMarker('spec', { attrs: { spec: 'context-layer', tg: 'TG-01' } }), literal);
  const parsed = parseMarker('spec', literal);
  assert.equal(parsed.attrs.spec, 'context-layer');
  assert.equal(parsed.attrs.tg, 'TG-01');
});

test('compat on-disk: spec role=sub — literal exato de issues-from-spec.mjs anterior à extração', () => {
  const literal = '<!-- prismanage:spec spec=context-layer role=sub -->';
  assert.equal(buildMarker('spec', { attrs: { spec: 'context-layer', role: 'sub' } }), literal);
  const parsed = parseMarker('spec', literal);
  assert.equal(parsed.attrs.spec, 'context-layer');
  assert.equal(parsed.attrs.role, 'sub');
});

// ─── Namespace ctx (novo — briefing, CTX-014/TG-12) suportado pelo util ────────
// CTX-001 enumera 4 namespaces (spec, journal, review, ctx). O consumo real do
// ctx é o TG-12; aqui garantimos só que o util o suporta parametricamente.

test('ctx: buildMarker/parse/has — namespace sem token se comporta como journal', () => {
  assert.equal(buildMarker('ctx'), '<!-- prismanage:ctx -->');
  assert.equal(hasMarker('ctx', '<!-- prismanage:ctx -->'), true);
  assert.equal(hasMarker('ctx', '<!-- prismanage:journal -->'), false);
  const parsed = parseMarker('ctx', 'antes\n<!-- prismanage:ctx -->\ndepois');
  assert.ok(parsed);
  assert.equal(parsed.namespace, 'ctx');
  assert.deepEqual(parsed.attrs, {});
});

test('ctx: suporta attrs (ex.: seção do briefing) — mesmo formato de spec', () => {
  const marker = buildMarker('ctx', { attrs: { section: 'briefing', issue: '46' } });
  assert.equal(marker, '<!-- prismanage:ctx section=briefing issue=46 -->');
  assert.deepEqual(parseMarker('ctx', marker).attrs, { section: 'briefing', issue: '46' });
});

// ─── Guard de cross-match na SEMÂNTICA do chamador (não só no parse bruto) ─────
// O bug real (view×view-layer) vive na comparação do chamador (issues-from-spec
// fetchFeatureIndex: attrs.spec === wanted). Este helper replica essa semântica
// exata para guardá-la — o teste de parse sozinho não guardaria a regressão.

function matchesFeature(body, wanted) {
  const parsed = parseMarker('spec', body);
  return !!parsed && (parsed.attrs.spec ?? '').toLowerCase() === wanted.toLowerCase();
}

test('guard chamador: "view" NÃO casa marcador "view-layer" (igualdade exata, não prefixo)', () => {
  const body = '<!-- prismanage:spec spec=view-layer role=parent -->';
  assert.equal(matchesFeature(body, 'view'), false); // prefixo não pode casar
  assert.equal(matchesFeature(body, 'view-layer'), true); // exato casa
});

test('guard chamador: "c" NÃO casa marcador "c++" (metachar + igualdade exata)', () => {
  const body = '<!-- prismanage:spec spec=c++ role=parent -->';
  assert.equal(matchesFeature(body, 'c'), false);
  assert.equal(matchesFeature(body, 'c++'), true);
});

// ─── Extração de ciclo de review via util (o que cycle.mjs parseReviewCycles faz) ─
// Prova, a nível de util, o roteamento que cycle.mjs passou a usar (CTX-002):
// reconhecer o marcador de review pelo util em vez de regex ad-hoc.

test('review: token cru "c<N>" → número do ciclo via parseMarker (routing de cycle.mjs)', () => {
  const body = '## 🔍 Review c3 — pr-reviewer · opus — approve\n<!-- prismanage:review c3 -->';
  const marker = parseMarker('review', body);
  const tokMatch = /^c(\d+)$/.exec(marker.token);
  assert.ok(tokMatch);
  assert.equal(Number(tokMatch[1]), 3);
});

test('review: marcador sem token c<N> válido é ignorado (não vira ciclo)', () => {
  for (const bad of ['<!-- prismanage:review -->', '<!-- prismanage:review cabc -->']) {
    const marker = parseMarker('review', bad);
    const tokMatch = marker?.token ? /^c(\d+)$/.exec(marker.token) : null;
    assert.equal(tokMatch, null);
  }
});

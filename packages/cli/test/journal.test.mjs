/**
 * test/journal.test.mjs — funções puras do diário de implementação (node --test)
 *
 * Testa: renderJournalEntry, hasJournalMarker, isLastEntryDuplicate.
 * Zero rede — as funções com REST (appendJournalEntry) não são cobertas aqui.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  renderJournalEntry,
  hasJournalMarker,
  isLastEntryDuplicate,
  parsePaginatedSlurp,
  checkJournalBodyLength,
  deriveNextJournalBody,
  JOURNAL_MARKER,
  JOURNAL_HEADER,
} from '../src/github/lib/journal.mjs';

// ─── renderJournalEntry ───────────────────────────────────────────────────────

test('renderJournalEntry: formato canônico', () => {
  const out = renderJournalEntry({ date: '2026-07-03', stage: 'implementing', text: 'worktree X criada' });
  assert.equal(out, '### 2026-07-03 · implementing\nworktree X criada\n');
});

test('renderJournalEntry: stage com hífen (fix-1)', () => {
  const out = renderJournalEntry({ date: '2026-07-03', stage: 'fix-1', text: 'corrigido lint' });
  assert.equal(out, '### 2026-07-03 · fix-1\ncorrigido lint\n');
});

test('renderJournalEntry: texto com múltiplas linhas é preservado', () => {
  const text = 'linha 1\nlinha 2';
  const out = renderJournalEntry({ date: '2026-07-03', stage: 'review', text });
  assert.ok(out.includes('linha 1\nlinha 2'));
});

test('renderJournalEntry: determinístico (mesmo input → mesmo output)', () => {
  const args = { date: '2026-07-03', stage: 'spec', text: 'planejado' };
  assert.equal(renderJournalEntry(args), renderJournalEntry(args));
});

// ─── renderJournalEntry com actor (3º segmento opcional) ─────────────────────

test('renderJournalEntry: com actor → heading com 3º segmento', () => {
  const out = renderJournalEntry({ date: '2026-07-03', stage: 'implementing', text: 'nota', actor: 'implementor · sonnet' });
  assert.equal(out, '### 2026-07-03 · implementing · implementor · sonnet\nnota\n');
});

test('renderJournalEntry: actor humano sem modelo', () => {
  const out = renderJournalEntry({ date: '2026-07-03', stage: 'review', text: 'ok', actor: 'humano' });
  assert.equal(out, '### 2026-07-03 · review · humano\nok\n');
});

test('renderJournalEntry: sem actor → formato v0.2.0 byte-idêntico', () => {
  const out = renderJournalEntry({ date: '2026-07-03', stage: 'implementing', text: 'worktree X criada' });
  assert.equal(out, '### 2026-07-03 · implementing\nworktree X criada\n');
});

// ─── renderJournalEntry com time (hora opcional) ─────────────────────────────

test('renderJournalEntry: com time → heading inclui hora', () => {
  const out = renderJournalEntry({ date: '2026-07-03', time: '14:30', stage: 'implementing', text: 'nota' });
  assert.equal(out, '### 2026-07-03 14:30 · implementing\nnota\n');
});

test('renderJournalEntry: com time e actor → heading com data hora e 3º segmento', () => {
  const out = renderJournalEntry({ date: '2026-07-03', time: '14:30', stage: 'implementing', text: 'nota', actor: 'implementor · sonnet' });
  assert.equal(out, '### 2026-07-03 14:30 · implementing · implementor · sonnet\nnota\n');
});

test('renderJournalEntry: sem time → formato byte-idêntico ao legado', () => {
  const out = renderJournalEntry({ date: '2026-07-03', stage: 'spec', text: 'planejado' });
  assert.equal(out, '### 2026-07-03 · spec\nplanejado\n');
});

// ─── isLastEntryDuplicate com actor ───────────────────────────────────────────

const BASE_BODY_ACTOR = [
  '## 📓 Diário de implementação',
  '<!-- prismanage:journal -->',
  '',
  '### 2026-07-01 · spec',
  'planejado',
  '',
  '### 2026-07-02 · implementing · implementor · sonnet',
  'worktree criada',
  '',
].join('\n');

test('isLastEntryDuplicate: detecta dup com ator (stage + actor + text)', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY_ACTOR, 'implementing', 'worktree criada', 'implementor · sonnet'), true);
});

test('isLastEntryDuplicate: retorna false se actor difere', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY_ACTOR, 'implementing', 'worktree criada', 'orquestrador · fable'), false);
});

test('isLastEntryDuplicate: sem actor fornecido aceita entrada COM ator (compat)', () => {
  // Chamada sem actor (3º param do isLastEntryDuplicate undefined) → compara apenas stage+text
  assert.equal(isLastEntryDuplicate(BASE_BODY_ACTOR, 'implementing', 'worktree criada'), true);
});

test('isLastEntryDuplicate: entrada sem ator não é dup de entrada com ator', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY_ACTOR, 'implementing', 'worktree criada', 'humano'), false);
});

// ─── hasJournalMarker ────────────────────────────────────────────────────────

test('hasJournalMarker: detecta marker na primeira linha após header', () => {
  const body = `${JOURNAL_HEADER}\n${JOURNAL_MARKER}\n\n### 2026-07-03 · implementing\nnota\n`;
  assert.equal(hasJournalMarker(body), true);
});

test('hasJournalMarker: detecta marker em qualquer posição', () => {
  const body = `texto anterior\n${JOURNAL_MARKER}\ntexto posterior`;
  assert.equal(hasJournalMarker(body), true);
});

test('hasJournalMarker: retorna false sem marker', () => {
  const body = '## Comentário normal\nSem nada especial';
  assert.equal(hasJournalMarker(body), false);
});

test('hasJournalMarker: retorna false em string vazia', () => {
  assert.equal(hasJournalMarker(''), false);
});

test('hasJournalMarker: retorna false quando body é undefined/null', () => {
  assert.equal(hasJournalMarker(undefined), false);
  assert.equal(hasJournalMarker(null), false);
});

// ─── isLastEntryDuplicate ─────────────────────────────────────────────────────

const BASE_BODY = [
  JOURNAL_HEADER,
  JOURNAL_MARKER,
  '',
  '### 2026-07-01 · spec',
  'planejado',
  '',
  '### 2026-07-02 · implementing',
  'worktree criada',
  '',
].join('\n');

test('isLastEntryDuplicate: detecta última entrada idêntica (stage + text)', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY, 'implementing', 'worktree criada'), true);
});

test('isLastEntryDuplicate: retorna false quando stage difere', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY, 'review', 'worktree criada'), false);
});

test('isLastEntryDuplicate: retorna false quando text difere', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY, 'implementing', 'outra nota'), false);
});

test('isLastEntryDuplicate: retorna false quando body vazio', () => {
  assert.equal(isLastEntryDuplicate('', 'implementing', 'nota'), false);
});

test('isLastEntryDuplicate: retorna false quando body sem headings', () => {
  const body = `${JOURNAL_HEADER}\n${JOURNAL_MARKER}\n`;
  assert.equal(isLastEntryDuplicate(body, 'implementing', 'nota'), false);
});

test('isLastEntryDuplicate: última entrada é a mais recente (não a primeira)', () => {
  // spec é a PRIMEIRA entrada, não a última — não deve ser reportada como duplicata
  assert.equal(isLastEntryDuplicate(BASE_BODY, 'spec', 'planejado'), false);
});

test('isLastEntryDuplicate: compara text trimado (ignora espaço extra)', () => {
  assert.equal(isLastEntryDuplicate(BASE_BODY, 'implementing', '  worktree criada  '), true);
});

// ─── isLastEntryDuplicate: suporte aos 4 formatos de heading (issue #5) ──────

const BODY_WITH_TIME = [
  '## 📓 Diário de implementação',
  '<!-- prismanage:journal -->',
  '',
  '### 2026-07-01 10:00 · spec',
  'planejado',
  '',
  '### 2026-07-01 11:30 · implementing · implementor · sonnet',
  'worktree criada',
  '',
].join('\n');

test('isLastEntryDuplicate: detecta dup em heading com hora e ator', () => {
  assert.equal(isLastEntryDuplicate(BODY_WITH_TIME, 'implementing', 'worktree criada', 'implementor · sonnet'), true);
});

test('isLastEntryDuplicate: retorna false se text difere em heading com hora', () => {
  assert.equal(isLastEntryDuplicate(BODY_WITH_TIME, 'implementing', 'outra nota', 'implementor · sonnet'), false);
});

test('isLastEntryDuplicate: retorna false se stage difere em heading com hora', () => {
  assert.equal(isLastEntryDuplicate(BODY_WITH_TIME, 'spec', 'planejado'), false);
});

test('isLastEntryDuplicate: compat retroativa — heading com hora sem ator aceita chamada sem actor', () => {
  const bodyHoraNoActor = [
    '## 📓 Diário de implementação',
    '<!-- prismanage:journal -->',
    '',
    '### 2026-07-01 14:00 · review',
    'gates verdes',
    '',
  ].join('\n');
  assert.equal(isLastEntryDuplicate(bodyHoraNoActor, 'review', 'gates verdes'), true);
});

// ─── Constantes exportadas ────────────────────────────────────────────────────

test('JOURNAL_MARKER é o valor esperado', () => {
  assert.equal(JOURNAL_MARKER, '<!-- prismanage:journal -->');
});

test('JOURNAL_HEADER é o valor esperado', () => {
  assert.equal(JOURNAL_HEADER, '## 📓 Diário de implementação');
});

// ─── parsePaginatedSlurp (E1) ─────────────────────────────────────────────────

test('parsePaginatedSlurp: páginas múltiplas são achatadas em array único', () => {
  const fixture = JSON.stringify([[{ id: 1 }, { id: 2 }], [{ id: 3 }]]);
  const result = parsePaginatedSlurp(fixture);
  assert.deepEqual(result, [{ id: 1 }, { id: 2 }, { id: 3 }]);
});

test('parsePaginatedSlurp: página única retorna array simples', () => {
  const fixture = JSON.stringify([[{ id: 1 }]]);
  const result = parsePaginatedSlurp(fixture);
  assert.deepEqual(result, [{ id: 1 }]);
});

test('parsePaginatedSlurp: zero páginas retorna array vazio', () => {
  const fixture = JSON.stringify([]);
  const result = parsePaginatedSlurp(fixture);
  assert.deepEqual(result, []);
});

// ─── isLastEntryDuplicate: texto contendo heading não engana (W2) ─────────────

test('isLastEntryDuplicate: texto com heading interno não engana a checagem', () => {
  // A entrada real é "implementing" com texto simples.
  // Dentro do texto há uma linha que parece heading de entrada — não deve confundir.
  const bodyWithFakeHeading = [
    JOURNAL_HEADER,
    JOURNAL_MARKER,
    '',
    '### 2026-07-01 · spec',
    'planejado',
    '',
    '### 2026-07-02 · implementing',
    'veja decisão:\n### 2026-07-02 · fake\nesto é apenas texto, não heading de entrada',
    '',
  ].join('\n');

  // O stage "implementing" com o texto real deve ser detectado corretamente
  assert.equal(
    isLastEntryDuplicate(bodyWithFakeHeading, 'implementing', 'veja decisão:\n### 2026-07-02 · fake\nesto é apenas texto, não heading de entrada'),
    true,
  );
  // "fake" não deve ser considerado a última entrada
  assert.equal(isLastEntryDuplicate(bodyWithFakeHeading, 'fake', 'esto é apenas texto, não heading de entrada'), false);
});

test('isLastEntryDuplicate: texto multi-parágrafo é idempotente (regressão review c2)', () => {
  const textoMultiParagrafo = 'primeiro parágrafo da nota.\n\nsegundo parágrafo, após linha em branco.';

  // Entrada única com texto multi-parágrafo
  const single = [JOURNAL_HEADER, JOURNAL_MARKER, '', `### 2026-07-03 · fix-1`, textoMultiParagrafo, ''].join('\n');
  assert.equal(isLastEntryDuplicate(single, 'fix-1', textoMultiParagrafo), true);

  // Após append de uma segunda entrada multi-parágrafo
  const appended = `${single.trimEnd()}\n\n### 2026-07-03 · review\n${textoMultiParagrafo}\n`;
  assert.equal(isLastEntryDuplicate(appended, 'review', textoMultiParagrafo), true);
  // A entrada anterior não é mais a última
  assert.equal(isLastEntryDuplicate(appended, 'fix-1', textoMultiParagrafo), false);
});

// ─── checkJournalBodyLength (W3) ─────────────────────────────────────────────

test('checkJournalBodyLength: não lança para body dentro do limite', () => {
  assert.doesNotThrow(() => checkJournalBodyLength('a'.repeat(65536)));
});

test('checkJournalBodyLength: lança Error para body acima de 65536 chars', () => {
  assert.throws(
    () => checkJournalBodyLength('a'.repeat(65537)),
    /65536/,
  );
});

// ─── deriveNextJournalBody (E1/TG-03 — função pura, núcleo do contrato de concorrência) ──

test('deriveNextJournalBody: append normal produz currentBody.trimEnd() + entryText', () => {
  const entry = { date: '2026-07-13', stage: 'implementing', text: 'nova nota' };
  const result = deriveNextJournalBody(BASE_BODY, entry);
  assert.deepEqual(result, {
    action: 'append',
    body: `${BASE_BODY.trimEnd()}\n\n${renderJournalEntry(entry)}`,
  });
});

test('deriveNextJournalBody: entrada duplicada (igual à última) retorna { action: "skip" }', () => {
  const result = deriveNextJournalBody(BASE_BODY, { date: '2026-07-13', stage: 'implementing', text: 'worktree criada' });
  assert.deepEqual(result, { action: 'skip' });
});

test('deriveNextJournalBody: dedup com actor — reusa isLastEntryDuplicate', () => {
  const result = deriveNextJournalBody(BASE_BODY_ACTOR, {
    date: '2026-07-13', stage: 'implementing', text: 'worktree criada', actor: 'implementor · sonnet',
  });
  assert.deepEqual(result, { action: 'skip' });
});

test('deriveNextJournalBody: body acima de 65536 chars lança (reusa checkJournalBodyLength)', () => {
  const hugeBody = `${JOURNAL_HEADER}\n${JOURNAL_MARKER}\n\n${'a'.repeat(65536)}`;
  assert.throws(
    () => deriveNextJournalBody(hugeBody, { date: '2026-07-13', stage: 'implementing', text: 'nota' }),
    /65536/,
  );
});

test('deriveNextJournalBody: é pura — mesmo input produz mesmo output, sem efeito colateral', () => {
  const entry = { date: '2026-07-13', stage: 'review', text: 'gates verdes' };
  const r1 = deriveNextJournalBody(BASE_BODY, entry);
  const r2 = deriveNextJournalBody(BASE_BODY, entry);
  assert.deepEqual(r1, r2);
});

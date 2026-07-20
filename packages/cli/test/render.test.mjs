/**
 * test/render.test.mjs — renderForRole (lib/context/render.mjs)
 *
 * Testa: ROLE_VIEWS/DEFAULT_VIEW e renderForRole — validações, recorte por
 * papel (CTX-010), label (persona vs. renderActor-equivalente), sufixos de
 * item (stale/não-verificado), completude nunca oculta (CTX-004) e
 * determinismo. Zero rede — render.mjs é 100% puro.
 *
 * Fixtures via makeContextPacket/makeSection/makeItem (../src/lib/context/packet.mjs)
 * com `generatedAt` fixo. Registry real de ACTORS importado de
 * ../src/github/lib/actors.mjs — este teste PODE importar github/lib; só
 * src/lib/context/* não pode (CTX-017).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SOURCE_KIND,
  COMPLETENESS,
  makeItem,
  markStale,
  makeSection,
  makeContextPacket,
  makeVerdict,
} from '../src/lib/context/packet.mjs';

import { ACTORS } from '../src/github/lib/actors.mjs';

import { renderForRole } from '../src/lib/context/render.mjs';

const GENERATED_AT = '2026-07-14T00:00:00.000Z';

// ─── Fixtures ───────────────────────────────────────────────────────────────

function factItem(value) {
  return makeItem({ value, source: { kind: SOURCE_KIND.ISSUE_BODY } });
}

function journalSection(n, name = 'journal') {
  const items = [];
  for (let i = 1; i <= n; i += 1) {
    items.push(makeItem({ value: `j${i}`, source: { kind: SOURCE_KIND.JOURNAL_ENTRY, actorRole: 'implementor' } }));
  }
  return makeSection({ name, completeness: COMPLETENESS.AUTHORITATIVE, items });
}

function reviewsSection(n) {
  const items = [];
  for (let i = 1; i <= n; i += 1) {
    items.push(makeItem({ value: `r${i}`, source: { kind: SOURCE_KIND.REVIEW, actorRole: 'pr-reviewer' } }));
  }
  return makeSection({ name: 'reviews', completeness: COMPLETENESS.AUTHORITATIVE, items });
}

function tokenAbsent(text, token) {
  return !new RegExp(`\\b${token}\\b`).test(text);
}

function tokenPresent(text, token) {
  return new RegExp(`\\b${token}\\b`).test(text);
}

// ─── 1. actors ausente/{} lança erro ───────────────────────────────────────

test('renderForRole: actors ausente lança erro (registry obrigatório)', () => {
  const packet = makeContextPacket({ ref: 'o/r#1a', generatedAt: GENERATED_AT, sections: [] });
  assert.throws(
    () => renderForRole(packet, 'implementor'),
    /registry `actors`.*obrigat[oó]rio/,
  );
});

test('renderForRole: actors = {} lança erro (registry obrigatório)', () => {
  const packet = makeContextPacket({ ref: 'o/r#1b', generatedAt: GENERATED_AT, sections: [] });
  assert.throws(
    () => renderForRole(packet, 'implementor', { actors: {} }),
    /registry `actors`.*obrigat[oó]rio/,
  );
});

// ─── 2. papel fora do registry ─────────────────────────────────────────────

test('renderForRole: papel fora do registry lança erro com lista de papéis válidos', () => {
  const packet = makeContextPacket({ ref: 'o/r#2', generatedAt: GENERATED_AT, sections: [] });
  assert.throws(
    () => renderForRole(packet, 'qa-bot', { actors: ACTORS }),
    (err) => err instanceof Error
      && /Papel desconhecido: "qa-bot"/.test(err.message)
      && err.message.includes('spec-planner')
      && err.message.includes('humano'),
  );
});

// ─── 3. Recorte central: pr-reviewer NÃO recebe o journal inteiro ──────────

test('renderForRole: pr-reviewer corta journal para as últimas 3 (requisito central)', () => {
  const journal = journalSection(10);
  const packet = makeContextPacket({ ref: 'o/r#3', generatedAt: GENERATED_AT, sections: [journal] });
  const out = renderForRole(packet, 'pr-reviewer', { actors: ACTORS });

  assert.ok(tokenPresent(out, 'j8'));
  assert.ok(tokenPresent(out, 'j9'));
  assert.ok(tokenPresent(out, 'j10'));
  for (let i = 1; i <= 7; i += 1) {
    assert.ok(tokenAbsent(out, `j${i}`), `não deveria conter j${i}`);
  }
  assert.ok(out.includes('(últimas 3 de 10)'));
});

// ─── 4. Recorte do implementor: só o último review + journal últimos 5 ────

test('renderForRole: implementor mostra só o último review e os 5 journal mais recentes', () => {
  const reviews = reviewsSection(3);
  const journal = journalSection(7);
  const packet = makeContextPacket({ ref: 'o/r#4', generatedAt: GENERATED_AT, sections: [reviews, journal] });
  const out = renderForRole(packet, 'implementor', { actors: ACTORS });

  assert.ok(tokenPresent(out, 'r3'));
  assert.ok(tokenAbsent(out, 'r1'));
  assert.ok(tokenAbsent(out, 'r2'));
  assert.ok(out.includes('(últimas 1 de 3)'));

  for (let i = 3; i <= 7; i += 1) {
    assert.ok(tokenPresent(out, `j${i}`));
  }
  assert.ok(tokenAbsent(out, 'j1'));
  assert.ok(tokenAbsent(out, 'j2'));
  assert.ok(out.includes('(últimas 5 de 7)'));
});

// ─── 4b. Recorte do spec-planner: tudo, sem corte (inclui spec, sem tail) ──

test('renderForRole: spec-planner mostra body+spec+journal+reviews inteiros, sem corte', () => {
  const body = makeSection({ name: 'body', completeness: COMPLETENESS.AUTHORITATIVE, items: [factItem('body texto')] });
  const spec = makeSection({ name: 'spec', completeness: COMPLETENESS.AUTHORITATIVE, items: [factItem('spec texto')] });
  const journal = journalSection(7);
  const reviews = reviewsSection(3);
  const packet = makeContextPacket({ ref: 'o/r#4b', generatedAt: GENERATED_AT, sections: [body, spec, journal, reviews] });
  const out = renderForRole(packet, 'spec-planner', { actors: ACTORS });

  assert.ok(out.includes('### spec'), 'spec-planner deve receber a seção spec (fora do order de orquestrador)');
  for (let i = 1; i <= 7; i += 1) {
    assert.ok(tokenPresent(out, `j${i}`), `journal j${i} deveria estar presente sem corte`);
  }
  for (let i = 1; i <= 3; i += 1) {
    assert.ok(tokenPresent(out, `r${i}`), `review r${i} deveria estar presente sem corte`);
  }
  assert.ok(!out.includes('(últimas'), 'spec-planner não deve ter nenhuma seção cortada por tail');
});

// ─── 5. Orquestrador omite a seção spec ────────────────────────────────────

test('renderForRole: orquestrador não inclui a seção spec', () => {
  const body = makeSection({ name: 'body', completeness: COMPLETENESS.AUTHORITATIVE, items: [factItem('body texto')] });
  const spec = makeSection({ name: 'spec', completeness: COMPLETENESS.AUTHORITATIVE, items: [factItem('spec texto')] });
  const journal = journalSection(1);
  const reviews = reviewsSection(1);
  const packet = makeContextPacket({ ref: 'o/r#5', generatedAt: GENERATED_AT, sections: [body, spec, journal, reviews] });
  const out = renderForRole(packet, 'orquestrador', { actors: ACTORS });

  assert.ok(!out.includes('### spec'));
});

// ─── 6. Label: persona > renderActor-equivalente > humano sem modelo ───────

test('renderForRole: label usa persona quando configurada', () => {
  const packet = makeContextPacket({ ref: 'o/r#6a', generatedAt: GENERATED_AT, sections: [] });
  const personas = { 'pr-reviewer': { name: 'Ana', title: 'Staff Eng', githubLogin: 'ana', tokenEnv: 'X_TOKEN' } };
  const out = renderForRole(packet, 'pr-reviewer', { actors: ACTORS, personas });

  assert.ok(out.includes('Ana (Staff Eng)'));
});

test('renderForRole: sem persona o label cai no equivalente de renderActor', () => {
  const packet = makeContextPacket({ ref: 'o/r#6b', generatedAt: GENERATED_AT, sections: [] });
  const out = renderForRole(packet, 'pr-reviewer', { actors: ACTORS });

  assert.ok(out.includes('pr-reviewer'));
});

test('renderForRole: papel humano (modelo null) tem label sem " · "', () => {
  const packet = makeContextPacket({ ref: 'o/r#6c', generatedAt: GENERATED_AT, sections: [] });
  const out = renderForRole(packet, 'humano', { actors: ACTORS });
  const headerLine = out.split('\n')[0];

  assert.equal(headerLine, '## Contexto — o/r#6c — humano');
});

// ─── 7. Papel custom sem ROLE_VIEWS própria cai em DEFAULT_VIEW ───────────

test('renderForRole: papel custom sem entrada em ROLE_VIEWS usa DEFAULT_VIEW (todas as seções)', () => {
  const body = makeSection({ name: 'body', completeness: COMPLETENESS.AUTHORITATIVE, items: [factItem('body texto')] });
  const spec = makeSection({ name: 'spec', completeness: COMPLETENESS.AUTHORITATIVE, items: [factItem('spec texto')] });
  const journal = journalSection(1);
  const reviews = reviewsSection(1);
  const packet = makeContextPacket({ ref: 'o/r#7', generatedAt: GENERATED_AT, sections: [body, spec, journal, reviews] });
  const customActors = { ...ACTORS, qa: 'haiku' };

  assert.doesNotThrow(() => renderForRole(packet, 'qa', { actors: customActors }));
  const out = renderForRole(packet, 'qa', { actors: customActors });

  assert.ok(out.includes('### body'));
  assert.ok(out.includes('### spec'));
  assert.ok(out.includes('### journal'));
  assert.ok(out.includes('### reviews'));
});

// ─── 8. Sufixos de item: stale e agent-assertion não-verificado ───────────

test('renderForRole: item stale mostra sufixo "⚠ stale"', () => {
  const pointerItem = markStale(makeItem({ value: 'arquivo.mjs', source: { kind: SOURCE_KIND.PATH } }));
  const body = makeSection({ name: 'body', completeness: COMPLETENESS.BEST_EFFORT, items: [pointerItem] });
  const packet = makeContextPacket({ ref: 'o/r#8a', generatedAt: GENERATED_AT, sections: [body] });
  const out = renderForRole(packet, 'humano', { actors: ACTORS });

  assert.ok(out.includes('⚠ stale'));
});

test('renderForRole: item agent-assertion (verified: false) mostra sufixo "(não verificado)"', () => {
  const journal = journalSection(1);
  const packet = makeContextPacket({ ref: 'o/r#8b', generatedAt: GENERATED_AT, sections: [journal] });
  const out = renderForRole(packet, 'humano', { actors: ACTORS });

  assert.ok(out.includes('_(não verificado)_'));
});

// ─── 9. Seção missing/vazia nunca é ocultada (CTX-004) ────────────────────

test('renderForRole: seção missing/vazia é renderizada (heading + _sem itens_)', () => {
  const body = makeSection({ name: 'body', completeness: COMPLETENESS.AUTHORITATIVE, items: [factItem('body texto')] });
  const spec = makeSection({ name: 'spec', completeness: COMPLETENESS.MISSING, items: [] });
  const packet = makeContextPacket({ ref: 'o/r#9', generatedAt: GENERATED_AT, sections: [body, spec] });
  const out = renderForRole(packet, 'humano', { actors: ACTORS });

  assert.ok(out.includes('### spec [missing]'));
  assert.ok(out.includes('_sem itens_'));
});

// ─── 10. Determinismo + linha de verdicts presente/ausente ────────────────

test('renderForRole: determinístico — mesma entrada produz a mesma string', () => {
  const body = journalSection(1, 'body');
  const packet = makeContextPacket({ ref: 'o/r#10a', generatedAt: GENERATED_AT, sections: [body] });
  const out1 = renderForRole(packet, 'implementor', { actors: ACTORS });
  const out2 = renderForRole(packet, 'implementor', { actors: ACTORS });

  assert.equal(out1, out2);
});

test('renderForRole: linha de verdicts presente quando packet.verdicts não-vazio (pr-reviewer)', () => {
  const body = makeSection({ name: 'body', completeness: COMPLETENESS.AUTHORITATIVE, items: [factItem('body texto')] });
  const verdict = makeVerdict({ verdict: 'approve', cycle: 1, ref: 'o/r#10b' });
  const packet = makeContextPacket({ ref: 'o/r#10b', generatedAt: GENERATED_AT, sections: [body], verdicts: [verdict] });
  const out = renderForRole(packet, 'pr-reviewer', { actors: ACTORS });

  assert.ok(out.includes('> verdicts: c1 approve'));
});

test('renderForRole: linha de verdicts ausente quando packet.verdicts vazio', () => {
  const body = makeSection({ name: 'body', completeness: COMPLETENESS.AUTHORITATIVE, items: [factItem('body texto')] });
  const packet = makeContextPacket({ ref: 'o/r#10c', generatedAt: GENERATED_AT, sections: [body], verdicts: [] });
  const out = renderForRole(packet, 'pr-reviewer', { actors: ACTORS });

  assert.ok(!out.includes('> verdicts:'));
});

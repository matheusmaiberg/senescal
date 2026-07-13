/**
 * test/packet.test.mjs — ContextPacket (lib/context/packet.mjs)
 *
 * Testa: classifyProvenance, makeItem, markStale, makeSection,
 * deriveCompleteness, makeContextPacket, packetAgeMs, isStalePacket,
 * isComplete, makeVerdict. Zero rede — packet.mjs é 100% puro.
 *
 * Cobertura obrigatória (issue #47/E7): ≥ 1 teste por CTX-003, CTX-004,
 * CTX-005, CTX-016 + imutabilidade geral.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PROVENANCE,
  COMPLETENESS,
  SOURCE_KIND,
  VERDICTS,
  classifyProvenance,
  makeItem,
  markStale,
  makeSection,
  deriveCompleteness,
  makeContextPacket,
  packetAgeMs,
  isStalePacket,
  isComplete,
  makeVerdict,
} from '../src/lib/context/packet.mjs';

// ─── CTX-003: classifyProvenance ───────────────────────────────────────────────

test('classifyProvenance: path → pointer', () => {
  assert.equal(classifyProvenance({ kind: SOURCE_KIND.PATH }), PROVENANCE.POINTER);
});

test('classifyProvenance: glob → pointer', () => {
  assert.equal(classifyProvenance({ kind: SOURCE_KIND.GLOB }), PROVENANCE.POINTER);
});

test('classifyProvenance: ears-id → pointer', () => {
  assert.equal(classifyProvenance({ kind: SOURCE_KIND.EARS_ID }), PROVENANCE.POINTER);
});

test('classifyProvenance: issue-body → fact', () => {
  assert.equal(classifyProvenance({ kind: SOURCE_KIND.ISSUE_BODY }), PROVENANCE.FACT);
});

test('classifyProvenance: human-comment → fact', () => {
  assert.equal(classifyProvenance({ kind: SOURCE_KIND.HUMAN_COMMENT }), PROVENANCE.FACT);
});

test('classifyProvenance: journal-entry COM actorRole → agent-assertion', () => {
  assert.equal(
    classifyProvenance({ kind: SOURCE_KIND.JOURNAL_ENTRY, actorRole: 'implementor' }),
    PROVENANCE.AGENT_ASSERTION,
  );
});

test('classifyProvenance: review COM actorRole → agent-assertion', () => {
  assert.equal(
    classifyProvenance({ kind: SOURCE_KIND.REVIEW, actorRole: 'pr-reviewer' }),
    PROVENANCE.AGENT_ASSERTION,
  );
});

test('classifyProvenance: journal-entry SEM actorRole (humano editou à mão) → fact', () => {
  assert.equal(classifyProvenance({ kind: SOURCE_KIND.JOURNAL_ENTRY }), PROVENANCE.FACT);
  assert.equal(
    classifyProvenance({ kind: SOURCE_KIND.JOURNAL_ENTRY, actorRole: null }),
    PROVENANCE.FACT,
  );
});

test('classifyProvenance: review SEM actorRole → fact', () => {
  assert.equal(classifyProvenance({ kind: SOURCE_KIND.REVIEW, actorRole: null }), PROVENANCE.FACT);
});

test('classifyProvenance: kind inválido/desconhecido → throws', () => {
  assert.throws(() => classifyProvenance({ kind: 'nope' }), /SOURCE_KIND desconhecido/);
  assert.throws(() => classifyProvenance({}), /SOURCE_KIND desconhecido/);
  assert.throws(() => classifyProvenance(undefined), /SOURCE_KIND desconhecido/);
});

// ─── CTX-003: makeItem ─────────────────────────────────────────────────────────

test('makeItem: agent-assertion (journal-entry + actorRole) → verified:false', () => {
  const item = makeItem({
    value: 'implementor · sonnet fez X',
    source: { kind: SOURCE_KIND.JOURNAL_ENTRY, actorRole: 'implementor' },
  });
  assert.equal(item.provenance, PROVENANCE.AGENT_ASSERTION);
  assert.equal(item.verified, false);
  assert.equal(item.stale, false);
});

test('makeItem: fact (issue-body) → verified:true', () => {
  const item = makeItem({ value: 'texto da issue', source: { kind: SOURCE_KIND.ISSUE_BODY } });
  assert.equal(item.provenance, PROVENANCE.FACT);
  assert.equal(item.verified, true);
});

test('makeItem: pointer (path) → verified:true', () => {
  const item = makeItem({ value: 'src/foo.mjs', source: { kind: SOURCE_KIND.PATH, ref: 'src/foo.mjs' } });
  assert.equal(item.provenance, PROVENANCE.POINTER);
  assert.equal(item.verified, true);
});

test('makeItem: journal-entry sem actorRole (fact) → verified:true', () => {
  const item = makeItem({ value: 'entrada editada à mão', source: { kind: SOURCE_KIND.JOURNAL_ENTRY } });
  assert.equal(item.provenance, PROVENANCE.FACT);
  assert.equal(item.verified, true);
});

// ─── markStale / imutabilidade de item ─────────────────────────────────────────

test('markStale: retorna cópia com stale:true sem mutar o original', () => {
  const original = makeItem({ value: 'src/foo.mjs', source: { kind: SOURCE_KIND.PATH } });
  const stale = markStale(original);
  assert.equal(stale.stale, true);
  assert.equal(original.stale, false);
  assert.notEqual(stale, original);
});

test('makeItem: item retornado é congelado (Object.isFrozen)', () => {
  const item = makeItem({ value: 'x', source: { kind: SOURCE_KIND.ISSUE_BODY } });
  assert.ok(Object.isFrozen(item));
  assert.ok(Object.isFrozen(item.source));
});

test('makeItem: mutar o item retornado não afeta o congelado (throws em strict / no-op)', () => {
  const item = makeItem({ value: 'x', source: { kind: SOURCE_KIND.ISSUE_BODY } });
  assert.throws(() => {
    'use strict';
    item.value = 'mutado';
  }, TypeError);
  assert.equal(item.value, 'x');
});

// ─── CTX-004: makeSection ───────────────────────────────────────────────────────

test('makeSection: sem `name` → throws', () => {
  assert.throws(() => makeSection({ completeness: COMPLETENESS.MISSING }), /`name` é obrigatório/);
});

test('makeSection: sem `completeness` → throws', () => {
  assert.throws(() => makeSection({ name: 'briefing' }), /completeness obrigatória e válida/);
});

test('makeSection: completeness inválida → throws', () => {
  assert.throws(
    () => makeSection({ name: 'briefing', completeness: 'bogus' }),
    /completeness obrigatória e válida/,
  );
});

test('makeSection: missing/best-effort/authoritative → ok e congelado', () => {
  for (const completeness of Object.values(COMPLETENESS)) {
    const section = makeSection({ name: 'sec', completeness });
    assert.equal(section.completeness, completeness);
    assert.ok(Object.isFrozen(section));
    assert.ok(Object.isFrozen(section.items));
  }
});

// ─── CTX-004: deriveCompleteness ───────────────────────────────────────────────

test('deriveCompleteness: status rejected → missing', () => {
  assert.equal(deriveCompleteness({ status: 'rejected' }), COMPLETENESS.MISSING);
});

test('deriveCompleteness: fulfilled + empty → missing', () => {
  assert.equal(deriveCompleteness({ status: 'fulfilled', empty: true }), COMPLETENESS.MISSING);
});

test('deriveCompleteness: fulfilled + degraded → best-effort', () => {
  assert.equal(deriveCompleteness({ status: 'fulfilled', degraded: true }), COMPLETENESS.BEST_EFFORT);
});

test('deriveCompleteness: fulfilled sem flags → authoritative', () => {
  assert.equal(deriveCompleteness({ status: 'fulfilled' }), COMPLETENESS.AUTHORITATIVE);
});

// ─── CTX-004: makeContextPacket rejeita seção sem completude válida ────────────

test('makeContextPacket: rejeita seção montada à mão sem completude válida', () => {
  assert.throws(
    () => makeContextPacket({ ref: 'owner/repo#47', sections: [{ name: 'sec', items: [] }] }),
    /toda seção precisa de completude válida/,
  );
  assert.throws(
    () => makeContextPacket({ ref: 'owner/repo#47', sections: [null] }),
    /toda seção precisa de completude válida/,
  );
});

// ─── CTX-004: isComplete ────────────────────────────────────────────────────────

test('isComplete: false se alguma seção não-authoritative', () => {
  const packet = makeContextPacket({
    ref: 'owner/repo#47',
    sections: [
      makeSection({ name: 'a', completeness: COMPLETENESS.AUTHORITATIVE }),
      makeSection({ name: 'b', completeness: COMPLETENESS.MISSING }),
    ],
  });
  assert.equal(isComplete(packet), false);
});

test('isComplete: false se packet sem seções', () => {
  const packet = makeContextPacket({ ref: 'owner/repo#47' });
  assert.equal(isComplete(packet), false);
});

test('isComplete: true se todas as seções são authoritative', () => {
  const packet = makeContextPacket({
    ref: 'owner/repo#47',
    sections: [
      makeSection({ name: 'a', completeness: COMPLETENESS.AUTHORITATIVE }),
      makeSection({ name: 'b', completeness: COMPLETENESS.AUTHORITATIVE }),
    ],
  });
  assert.equal(isComplete(packet), true);
});

// ─── CTX-005: makeContextPacket — frescor ──────────────────────────────────────

test('makeContextPacket: sem `ref` → throws', () => {
  assert.throws(() => makeContextPacket({}), /`ref` é obrigatório/);
  assert.throws(() => makeContextPacket({ ref: '' }), /`ref` é obrigatório/);
});

test('makeContextPacket: carimba generatedAt default como ISO-8601 válido', () => {
  const packet = makeContextPacket({ ref: 'owner/repo#47' });
  assert.ok(packet.generatedAt);
  assert.ok(!Number.isNaN(Date.parse(packet.generatedAt)));
});

test('makeContextPacket: generatedAt explícito é preservado', () => {
  const packet = makeContextPacket({ ref: 'owner/repo#47', generatedAt: '2026-01-01T00:00:00.000Z' });
  assert.equal(packet.generatedAt, '2026-01-01T00:00:00.000Z');
});

test('makeContextPacket: etag default é null', () => {
  const packet = makeContextPacket({ ref: 'owner/repo#47' });
  assert.equal(packet.etag, null);
});

test('makeContextPacket: etag explícito é preservado', () => {
  const packet = makeContextPacket({ ref: 'owner/repo#47', etag: 'W/"abc123"' });
  assert.equal(packet.etag, 'W/"abc123"');
});

// ─── CTX-005: packetAgeMs / isStalePacket ──────────────────────────────────────

test('packetAgeMs: determinístico com `now` injetado', () => {
  const packet = makeContextPacket({ ref: 'owner/repo#47', generatedAt: '2026-01-01T00:00:00.000Z' });
  const now = Date.parse('2026-01-01T00:00:05.000Z');
  assert.equal(packetAgeMs(packet, now), 5000);
});

test('isStalePacket: exige maxAgeMs numérico', () => {
  const packet = makeContextPacket({ ref: 'owner/repo#47' });
  assert.throws(() => isStalePacket(packet, {}), /`maxAgeMs`/);
  assert.throws(() => isStalePacket(packet, { maxAgeMs: NaN }), /`maxAgeMs`/);
  assert.throws(() => isStalePacket(packet, { maxAgeMs: 'x' }), /`maxAgeMs`/);
});

test('isStalePacket: respeita maxAgeMs — limite inferior (idade < limite → não stale)', () => {
  const packet = makeContextPacket({ ref: 'owner/repo#47', generatedAt: '2026-01-01T00:00:00.000Z' });
  const now = Date.parse('2026-01-01T00:00:05.000Z'); // idade 5000ms
  assert.equal(isStalePacket(packet, { maxAgeMs: 10000, now }), false);
});

test('isStalePacket: respeita maxAgeMs — limite superior (idade > limite → stale)', () => {
  const packet = makeContextPacket({ ref: 'owner/repo#47', generatedAt: '2026-01-01T00:00:00.000Z' });
  const now = Date.parse('2026-01-01T00:00:20.000Z'); // idade 20000ms
  assert.equal(isStalePacket(packet, { maxAgeMs: 10000, now }), true);
});

test('isStalePacket: idade exatamente igual a maxAgeMs → não stale (estritamente maior)', () => {
  const packet = makeContextPacket({ ref: 'owner/repo#47', generatedAt: '2026-01-01T00:00:00.000Z' });
  const now = Date.parse('2026-01-01T00:00:10.000Z'); // idade 10000ms
  assert.equal(isStalePacket(packet, { maxAgeMs: 10000, now }), false);
});

// ─── CTX-016: makeVerdict ───────────────────────────────────────────────────────

test('makeVerdict: aceita approve/needs_fixes/reject', () => {
  for (const verdict of VERDICTS) {
    const v = makeVerdict({ verdict, cycle: 1 });
    assert.equal(v.verdict, verdict);
    assert.equal(v.cycle, 1);
    assert.equal(v.ref, null);
  }
});

test('makeVerdict: rejeita verdict fora do enum', () => {
  assert.throws(() => makeVerdict({ verdict: 'bogus', cycle: 1 }), /verdict inválido/);
});

test('makeVerdict: rejeita cycle não-inteiro', () => {
  assert.throws(() => makeVerdict({ verdict: 'approve', cycle: 1.5 }), /cycle deve ser inteiro/);
  assert.throws(() => makeVerdict({ verdict: 'approve', cycle: 'x' }), /cycle deve ser inteiro/);
});

test('makeVerdict: rejeita cycle < 1', () => {
  assert.throws(() => makeVerdict({ verdict: 'approve', cycle: 0 }), /cycle deve ser inteiro/);
  assert.throws(() => makeVerdict({ verdict: 'approve', cycle: -1 }), /cycle deve ser inteiro/);
});

test('makeVerdict: preserva ref explícito e congela o registro', () => {
  const v = makeVerdict({ verdict: 'needs_fixes', cycle: 2, ref: 'owner/repo#47' });
  assert.equal(v.ref, 'owner/repo#47');
  assert.ok(Object.isFrozen(v));
});

test('makeVerdict: entra em packet.verdicts', () => {
  const v = makeVerdict({ verdict: 'approve', cycle: 1, ref: 'owner/repo#47' });
  const packet = makeContextPacket({ ref: 'owner/repo#47', verdicts: [v] });
  assert.deepEqual(packet.verdicts[0], v);
});

// ─── Imutabilidade geral ────────────────────────────────────────────────────────

test('imutabilidade: Object.isFrozen verdadeiro para item/seção/packet/verdict', () => {
  const item = makeItem({ value: 'x', source: { kind: SOURCE_KIND.ISSUE_BODY } });
  const section = makeSection({ name: 'sec', items: [item], completeness: COMPLETENESS.AUTHORITATIVE });
  const verdict = makeVerdict({ verdict: 'approve', cycle: 1 });
  const packet = makeContextPacket({ ref: 'owner/repo#47', sections: [section], verdicts: [verdict] });

  assert.ok(Object.isFrozen(item));
  assert.ok(Object.isFrozen(section));
  assert.ok(Object.isFrozen(section.items));
  assert.ok(Object.isFrozen(verdict));
  assert.ok(Object.isFrozen(packet));
  assert.ok(Object.isFrozen(packet.sections));
  assert.ok(Object.isFrozen(packet.verdicts));
});

test('imutabilidade: mutar seção/packet retornados não afeta os congelados', () => {
  const section = makeSection({ name: 'sec', completeness: COMPLETENESS.AUTHORITATIVE });
  const packet = makeContextPacket({ ref: 'owner/repo#47', sections: [section] });
  assert.throws(() => {
    'use strict';
    packet.ref = 'mutado';
  }, TypeError);
  assert.throws(() => {
    'use strict';
    section.completeness = 'mutado';
  }, TypeError);
  assert.equal(packet.ref, 'owner/repo#47');
  assert.equal(section.completeness, COMPLETENESS.AUTHORITATIVE);
});

test('determinístico: mesmo input com generatedAt/now fixos → mesmo output', () => {
  const input = { ref: 'owner/repo#47', generatedAt: '2026-01-01T00:00:00.000Z' };
  const p1 = makeContextPacket(input);
  const p2 = makeContextPacket(input);
  assert.deepEqual(p1, p2);
});

// ─── Endurecimento de defaults (achados da review adversarial) ──────────────────

test('CTX-003: actorRole só-whitespace degrada para fato, igual a "" (não afirmação-de-agente)', () => {
  // '   ' não é ator válido de ACTORS; classifica igual a '' / null → fato verificado.
  for (const actorRole of ['', '   ', null, undefined]) {
    const p = classifyProvenance({ kind: SOURCE_KIND.JOURNAL_ENTRY, actorRole });
    assert.equal(p, PROVENANCE.FACT, `actorRole=${JSON.stringify(actorRole)} deveria ser fato`);
  }
  assert.equal(classifyProvenance({ kind: SOURCE_KIND.JOURNAL_ENTRY, actorRole: 'implementor' }), PROVENANCE.AGENT_ASSERTION);
});

test('CTX-003: makeItem de REVIEW assinado marca verified:false (não só JOURNAL_ENTRY)', () => {
  const item = makeItem({ value: 'approve por pr-reviewer', source: { kind: SOURCE_KIND.REVIEW, actorRole: 'pr-reviewer' } });
  assert.equal(item.provenance, PROVENANCE.AGENT_ASSERTION);
  assert.equal(item.verified, false);
});

test('CTX-004: deriveCompleteness lança em status desconhecido (nunca cai em authoritative)', () => {
  for (const status of ['weird-typo', 'pending', undefined, '']) {
    assert.throws(() => deriveCompleteness({ status }), /status inválido/, `status=${JSON.stringify(status)} deveria lançar`);
  }
});

test('CTX-005: makeContextPacket lança em generatedAt não-parseável (não vira sempre-fresco silencioso)', () => {
  assert.throws(() => makeContextPacket({ ref: 'owner/repo#47', generatedAt: 'garbage-not-a-date' }), /generatedAt inválido/);
  // e o caminho válido não regride:
  assert.doesNotThrow(() => makeContextPacket({ ref: 'owner/repo#47', generatedAt: '2026-01-01T00:00:00.000Z' }));
});

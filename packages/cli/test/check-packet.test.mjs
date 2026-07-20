/**
 * test/check-packet.test.mjs — github/check/packet.mjs (comando packet por papel).
 *
 * Caminho PURO, sem rede/auth: NÃO chama readContext() real. Monta um
 * ContextPacket-fixture à mão (via packet.mjs) e verifica que:
 *   1. renderForRole() recorta o MESMO packet de forma diferente por papel
 *      (implementor vs pr-reviewer vs orquestrador) — ordem e `tail` de ROLE_VIEWS.
 *   2. requireRoleFlag() aceita os papéis de ROLE_VIEWS e erra (com fix_hint)
 *      em papel ausente/inválido.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { renderForRole, ROLE_VIEWS } from '../src/lib/context/render.mjs';
import {
  makeContextPacket,
  makeSection,
  makeItem,
  makeVerdict,
  SOURCE_KIND,
  COMPLETENESS,
} from '../src/lib/context/packet.mjs';
import { ACTORS } from '../src/github/lib/actors.mjs';
import { requireRoleFlag, VALID_ROLES } from '../src/github/check/packet.mjs';

const REF = 'acme/widgets#42';

/**
 * Packet-fixture determinístico: body(1) + spec(2) + journal(7) + reviews(3),
 * dimensionado para EXERCITAR os cortes de ROLE_VIEWS:
 *   - journal 7 itens → implementor mostra 5, pr-reviewer mostra 3, orquestrador 7.
 *   - reviews 3 itens → implementor mostra 1, pr-reviewer/orquestrador mostram 3.
 *   - spec presente → orquestrador OMITE (spec fora do seu `order`).
 */
function fixturePacket(ref = REF) {
  const body = makeSection({
    name: 'body',
    completeness: COMPLETENESS.AUTHORITATIVE,
    items: [makeItem({ value: 'Corpo da issue\ncom duas linhas', source: { kind: SOURCE_KIND.ISSUE_BODY } })],
  });
  const spec = makeSection({
    name: 'spec',
    completeness: COMPLETENESS.AUTHORITATIVE,
    items: [
      makeItem({ value: 'docs/spec/a.md', source: { kind: SOURCE_KIND.PATH, ref: 'docs/spec/a.md' } }),
      makeItem({ value: 'docs/spec/b.md', source: { kind: SOURCE_KIND.PATH, ref: 'docs/spec/b.md' } }),
    ],
  });
  const journal = makeSection({
    name: 'journal',
    completeness: COMPLETENESS.AUTHORITATIVE,
    items: Array.from({ length: 7 }, (_, i) =>
      makeItem({
        value: `2026-07-0${i + 1} stage-${i + 1}`,
        source: { kind: SOURCE_KIND.JOURNAL_ENTRY, actorRole: 'implementor' },
      })),
  });
  const reviews = makeSection({
    name: 'reviews',
    completeness: COMPLETENESS.AUTHORITATIVE,
    items: Array.from({ length: 3 }, (_, i) =>
      makeItem({
        value: `c${i + 1} — pr-reviewer — approve`,
        source: { kind: SOURCE_KIND.REVIEW, actorRole: 'pr-reviewer' },
      })),
  });
  const verdicts = Array.from({ length: 3 }, (_, i) => makeVerdict({ verdict: 'approve', cycle: i + 1, ref }));
  return makeContextPacket({ ref, sections: [body, journal, reviews, spec], verdicts });
}

// ─── renderForRole: recorte POR PAPEL ─────────────────────────────────────────

test('implementor: body+spec+reviews(1)+journal(5), nessa ordem, com verdicts', () => {
  const out = renderForRole(fixturePacket(), 'implementor', { actors: ACTORS });

  assert.match(out, /## Contexto — acme\/widgets#42 —/);
  assert.match(out, /> papel: implementor/);
  assert.match(out, /> verdicts: c1 approve/);

  assert.match(out, /### body \[authoritative\]/);
  assert.match(out, /### spec \[authoritative\]/);
  assert.match(out, /### reviews \[authoritative\] \(últimas 1 de 3\)/);
  assert.match(out, /### journal \[authoritative\] \(últimas 5 de 7\)/);

  // Ordem do view: body → spec → reviews → journal.
  assert.ok(out.indexOf('### body') < out.indexOf('### spec'));
  assert.ok(out.indexOf('### spec') < out.indexOf('### reviews'));
  assert.ok(out.indexOf('### reviews') < out.indexOf('### journal'));

  // tail reviews:1 → só o ciclo mais recente (c3); c1/c2 cortados.
  assert.match(out, /c3 — pr-reviewer/);
  assert.doesNotMatch(out, /c1 — pr-reviewer/);
});

test('pr-reviewer: journal cortado em 3, TODOS os reviews (sem corte)', () => {
  const out = renderForRole(fixturePacket(), 'pr-reviewer', { actors: ACTORS });

  assert.match(out, /> papel: pr-reviewer/);
  assert.match(out, /### journal \[authoritative\] \(últimas 3 de 7\)/);

  // reviews sem `tail` → heading sem "(últimas ...)" e os 3 ciclos presentes.
  assert.match(out, /### reviews \[authoritative\]\n/);
  assert.doesNotMatch(out, /### reviews \[authoritative\] \(últimas/);
  assert.match(out, /c1 — pr-reviewer/);
  assert.match(out, /c2 — pr-reviewer/);
  assert.match(out, /c3 — pr-reviewer/);
});

test('orquestrador: OMITE spec, journal completo (sem corte), ordem journal→reviews→body', () => {
  const out = renderForRole(fixturePacket(), 'orquestrador', { actors: ACTORS });

  assert.match(out, /> papel: orquestrador/);

  // spec fora do `order` do orquestrador → seção ausente do render.
  assert.equal(out.indexOf('### spec'), -1);

  // journal sem `tail` → todas as 7 entradas, heading sem "(últimas ...)".
  assert.match(out, /### journal \[authoritative\]\n/);
  assert.doesNotMatch(out, /### journal \[authoritative\] \(últimas/);

  assert.match(out, /### reviews \[authoritative\]/);
  assert.match(out, /### body \[authoritative\]/);
  assert.ok(out.indexOf('### journal') < out.indexOf('### reviews'));
  assert.ok(out.indexOf('### reviews') < out.indexOf('### body'));
});

test('mesmo packet, recortes diferentes: implementor vs orquestrador divergem', () => {
  const packet = fixturePacket();
  const impl = renderForRole(packet, 'implementor', { actors: ACTORS });
  const orq = renderForRole(packet, 'orquestrador', { actors: ACTORS });
  assert.notEqual(impl, orq);
  // implementor tem spec; orquestrador não.
  assert.ok(impl.includes('### spec'));
  assert.ok(!orq.includes('### spec'));
});

test('renderForRole é determinístico: 2 chamadas → mesma string', () => {
  const packet = fixturePacket();
  assert.equal(
    renderForRole(packet, 'implementor', { actors: ACTORS }),
    renderForRole(packet, 'implementor', { actors: ACTORS }),
  );
});

// ─── requireRoleFlag: validação de --role ─────────────────────────────────────

test('requireRoleFlag: aceita todos os papéis de ROLE_VIEWS', () => {
  for (const role of VALID_ROLES) {
    const res = requireRoleFlag(role);
    assert.equal(res.fail, undefined, `esperava aceitar "${role}"`);
    assert.equal(res.role, role);
  }
});

test('requireRoleFlag: VALID_ROLES == chaves de ROLE_VIEWS', () => {
  assert.deepEqual([...VALID_ROLES].sort(), Object.keys(ROLE_VIEWS).sort());
});

test('requireRoleFlag: ausente/true/null/inválido → fail com fix_hint listando papéis', () => {
  for (const bad of [undefined, null, true, 'bogus', '', 42]) {
    const res = requireRoleFlag(bad);
    assert.ok(res.fail, `esperava fail para ${JSON.stringify(bad)}`);
    assert.equal(res.fail.ok, false);
    assert.ok(res.fail.fix_hint.includes('implementor'));
    assert.ok(res.fail.fix_hint.includes('pr-reviewer'));
    assert.equal(res.role, undefined);
  }
});

test('renderForRole: papel fora do registry `actors` falha-loud (camada dormente)', () => {
  assert.throws(() => renderForRole(fixturePacket(), 'bogus', { actors: ACTORS }), /Papel desconhecido/);
});

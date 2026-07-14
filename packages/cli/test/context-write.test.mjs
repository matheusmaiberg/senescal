/**
 * test/context-write.test.mjs — upsertContextComment / applyContextWrite (TG-06/CTX-009)
 *
 * Puros (casos 1-5) + gateway em memória, zero rede (casos 6-12) — padrão de
 * test/journal-concurrency.test.mjs (`makeStore()` com contadores
 * createCount/patchCount/getCount), copiado só na FORMA, não no conteúdo.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  assertValidSection,
  buildContextMarker,
  checkContextBodyLength,
  renderContextComment,
  extractContextPayload,
  findContextComment,
  applyContextWrite,
  upsertContextComment,
  CONTEXT_BODY_LIMIT,
  MAX_WRITE_ATTEMPTS,
} from '../src/github/lib/context-write.mjs';
import { buildMarker } from '../src/github/lib/markers.mjs';

const REF = 'acme/repo#51';

// ─── Store em memória (gateway) ────────────────────────────────────────────────

/**
 * Store em memória que implementa o gateway (list/get/create/patch) sobre uma
 * lista de comentários. `createCount`/`patchCount`/`getCount` contam chamadas
 * (usados para provar idempotência/dry-run/retry).
 * @param {Array<{ id?: number, body: string, user?: object }>} [initialComments]
 */
function makeStore(initialComments = []) {
  let nextId = 1;
  const comments = initialComments.map((c) => {
    const id = c.id ?? nextId;
    nextId = Math.max(nextId, id + 1);
    return { id, body: c.body, user: c.user ?? { login: 'someone' } };
  });

  const store = { comments, createCount: 0, patchCount: 0, getCount: 0 };

  store.gateway = {
    list: () => store.comments.map((c) => ({ ...c })),
    get: (id) => {
      store.getCount += 1;
      const c = store.comments.find((x) => x.id === id);
      assert.ok(c, `get: id ${id} não encontrado`);
      return { ...c };
    },
    create: (body) => {
      store.createCount += 1;
      const c = { id: nextId++, body, user: { login: 'writer-bot' } };
      store.comments.push(c);
      return { id: c.id, html_url: `https://example.test/comments/${c.id}` };
    },
    patch: (id, body) => {
      store.patchCount += 1;
      const c = store.comments.find((x) => x.id === id);
      assert.ok(c, `patch: id ${id} não encontrado`);
      c.body = body;
      return { id: c.id, html_url: `https://example.test/comments/${c.id}` };
    },
  };

  return store;
}

// ─── Caso 1 — buildContextMarker byte-exato ───────────────────────────────────

test('Caso 1: buildContextMarker byte-exato', () => {
  assert.equal(buildContextMarker('briefing'), '<!-- prismanage:ctx section=briefing -->');
});

// ─── Caso 2 — assertValidSection ──────────────────────────────────────────────

test('Caso 2: assertValidSection rejeita formatos inválidos', () => {
  assert.throws(() => assertValidSection(''));
  assert.throws(() => assertValidSection('a b'));
  assert.throws(() => assertValidSection('a=b'));
  assert.throws(() => assertValidSection('-inicio'));
  assert.throws(() => assertValidSection('a'.repeat(65)));
});

test('Caso 2: assertValidSection aceita formatos válidos', () => {
  assert.doesNotThrow(() => assertValidSection('briefing'));
  assert.doesNotThrow(() => assertValidSection('TG-06.brief_v2'));
});

// ─── Caso 3 — round-trip render/extract ───────────────────────────────────────

test('Caso 3: round-trip extractContextPayload(renderContextComment(...))', () => {
  const payload = 'linha 1\n\nlinha 2';
  const body = renderContextComment('s1', payload);
  assert.equal(extractContextPayload(body), payload);
});

test('Caso 3: extractContextPayload retorna null quando body não tem marcador ctx', () => {
  assert.equal(extractContextPayload('## Algo\nsem marcador nenhum'), null);
  assert.equal(extractContextPayload(buildMarker('journal')), null);
});

// ─── Caso 4 — findContextComment: igualdade exata, sem cross-match ───────────

test('Caso 4: findContextComment casa por igualdade EXATA de section', () => {
  const comments = [
    { id: 1, body: renderContextComment('briefing', 'payload de briefing') },
  ];
  assert.equal(findContextComment(comments, 'brief'), null, '"brief" não deve casar "briefing"');
  assert.equal(findContextComment(comments, 'briefing')?.id, 1);
});

test('Caso 4: comentário só com marcador spec/journal não casa', () => {
  const comments = [
    { id: 1, body: `${buildMarker('spec', { attrs: { spec: 'view-layer' } })}\nalgo` },
    { id: 2, body: `${buildMarker('journal')}\nalgo` },
  ];
  assert.equal(findContextComment(comments, 'briefing'), null);
});

test('Caso 4: primeiro match vence', () => {
  const comments = [
    { id: 1, body: renderContextComment('briefing', 'primeiro') },
    { id: 2, body: renderContextComment('briefing', 'segundo') },
  ];
  assert.equal(findContextComment(comments, 'briefing').id, 1);
});

// ─── Caso 5 — limites e validação ──────────────────────────────────────────────

test('Caso 5: checkContextBodyLength lança acima de CONTEXT_BODY_LIMIT', () => {
  assert.doesNotThrow(() => checkContextBodyLength('x'.repeat(CONTEXT_BODY_LIMIT)));
  assert.throws(() => checkContextBodyLength('x'.repeat(CONTEXT_BODY_LIMIT + 1)));
});

test('Caso 5: renderContextComment lança com payload vazio/não-string', () => {
  assert.throws(() => renderContextComment('briefing', ''));
  assert.throws(() => renderContextComment('briefing', '   '));
  assert.throws(() => renderContextComment('briefing', null));
  assert.throws(() => renderContextComment('briefing', 42));
});

// ─── Caso 6 — criação ──────────────────────────────────────────────────────────

test('Caso 6: store vazio → upsert cria — createCount=1, patchCount=0', () => {
  const store = makeStore([]);
  const payload = 'briefing inicial';

  const result = upsertContextComment(REF, 'briefing', payload, { gateway: store.gateway });

  assert.equal(result.result, 'created');
  assert.equal(store.createCount, 1);
  assert.equal(store.patchCount, 0);
  assert.equal(store.comments.length, 1);
  assert.equal(store.comments[0].body, renderContextComment('briefing', payload));
});

// ─── Caso 7 — idempotência (CTX-009) ───────────────────────────────────────────

test('Caso 7: upsert 2x com mesmo payload → 2ª chamada skipped, zero PATCH, um único comentário', () => {
  const store = makeStore([]);
  const payload = 'estado final desejado';

  const first = upsertContextComment(REF, 'briefing', payload, { gateway: store.gateway });
  const second = upsertContextComment(REF, 'briefing', payload, { gateway: store.gateway });

  assert.equal(first.result, 'created');
  assert.equal(second.result, 'skipped');
  assert.equal(store.createCount, 1);
  assert.equal(store.patchCount, 0);
  assert.equal(store.comments.length, 1);
});

// ─── Caso 8 — update ancorado ──────────────────────────────────────────────────

test('Caso 8: comentário existente → upsert payload novo PATCHa o MESMO commentId, marcador preservado', () => {
  const store = makeStore([{ id: 7, body: renderContextComment('briefing', 'payload antigo') }]);

  const result = upsertContextComment(REF, 'briefing', 'payload novo', { gateway: store.gateway });

  assert.equal(result.result, 'updated');
  assert.equal(result.commentId, 7);
  assert.equal(store.patchCount, 1);
  assert.equal(store.createCount, 0);
  assert.equal(store.comments.length, 1);
  assert.equal(store.comments[0].id, 7);
  assert.equal(extractContextPayload(store.comments[0].body), 'payload novo');
  assert.ok(store.comments[0].body.includes(buildContextMarker('briefing')));
});

// ─── Caso 9 — dry-run (CTX-009) ────────────────────────────────────────────────

test('Caso 9: dry-run na criação — sem write, action/body previstos', () => {
  const store = makeStore([]);
  const payload = 'previsto na criação';

  const result = upsertContextComment(REF, 'briefing', payload, { dryRun: true, gateway: store.gateway });

  assert.equal(result.result, 'dry-run');
  assert.equal(result.action, 'create');
  assert.equal(result.body, renderContextComment('briefing', payload));
  assert.equal(store.createCount, 0);
  assert.equal(store.patchCount, 0);
  assert.equal(store.comments.length, 0);
});

test('Caso 9: dry-run no update — sem write, action/body previstos', () => {
  const store = makeStore([{ id: 3, body: renderContextComment('briefing', 'antigo') }]);

  const result = upsertContextComment(REF, 'briefing', 'novo', { dryRun: true, gateway: store.gateway });

  assert.equal(result.result, 'dry-run');
  assert.equal(result.action, 'update');
  assert.equal(result.body, renderContextComment('briefing', 'novo'));
  assert.equal(store.createCount, 0);
  assert.equal(store.patchCount, 0);
  assert.equal(store.comments[0].body, renderContextComment('briefing', 'antigo'));
});

test('Caso 9: dry-run no skip (payload já idêntico) — sem write, body null', () => {
  const payload = 'já é o estado final';
  const store = makeStore([{ id: 5, body: renderContextComment('briefing', payload) }]);

  const result = upsertContextComment(REF, 'briefing', payload, { dryRun: true, gateway: store.gateway });

  assert.equal(result.action, 'skip');
  assert.equal(result.body, null);
  assert.equal(store.createCount, 0);
  assert.equal(store.patchCount, 0);
});

// ─── Caso 10 — ancoragem por seção ──────────────────────────────────────────────

test('Caso 10: dois comentários ctx (briefing e handoff) → upsert em handoff patcha SÓ o handoff', () => {
  const store = makeStore([
    { id: 1, body: renderContextComment('briefing', 'conteúdo do briefing') },
    { id: 2, body: renderContextComment('handoff', 'conteúdo antigo do handoff') },
  ]);

  const result = upsertContextComment(REF, 'handoff', 'conteúdo novo do handoff', { gateway: store.gateway });

  assert.equal(result.result, 'updated');
  assert.equal(result.commentId, 2);
  assert.equal(store.patchCount, 1);
  assert.equal(store.comments[0].body, renderContextComment('briefing', 'conteúdo do briefing'), 'briefing não deveria mudar');
  assert.equal(extractContextPayload(store.comments[1].body), 'conteúdo novo do handoff');
});

// ─── Caso 11 — read-back/retry (contrato D-01) ─────────────────────────────────

test('Caso 11: clobber entre patch e read-back → retry converge (patchCount=2)', () => {
  const store = makeStore([{ id: 1, body: renderContextComment('briefing', 'payload antigo') }]);

  const realPatch = store.gateway.patch;
  let clobbered = false;
  store.gateway.patch = (id, newBody) => {
    const result = realPatch(id, newBody);
    if (!clobbered) {
      clobbered = true;
      // Escritor concorrente sobrescreve o comentário logo após o PATCH desta
      // chamada, ANTES do read-back de verificação.
      const c = store.comments.find((x) => x.id === id);
      c.body = renderContextComment('briefing', 'clobber concorrente');
    }
    return result;
  };

  const result = upsertContextComment(REF, 'briefing', 'payload novo', { gateway: store.gateway });

  assert.equal(result.result, 'updated');
  assert.equal(store.patchCount, 2);
  assert.equal(extractContextPayload(store.comments[0].body), 'payload novo');
});

test('Caso 11: clobber persistente em toda tentativa → lança após MAX_WRITE_ATTEMPTS', () => {
  const store = makeStore([{ id: 1, body: renderContextComment('briefing', 'payload antigo') }]);

  const realPatch = store.gateway.patch;
  store.gateway.patch = (id, newBody) => {
    const result = realPatch(id, newBody);
    // A CADA patch, um clobber substitui o body por um payload diferente do
    // que acabou de ser escrito — o read-back nunca bate.
    const c = store.comments.find((x) => x.id === id);
    c.body = renderContextComment('briefing', `clobber #${store.patchCount}`);
    return result;
  };

  assert.throws(
    () => upsertContextComment(REF, 'briefing', 'payload novo', { gateway: store.gateway }),
    /não convergiu/,
  );
  assert.equal(store.patchCount, MAX_WRITE_ATTEMPTS);
});

// ─── Caso 12 — fail-loud ────────────────────────────────────────────────────────

test('Caso 12: payload não-string/vazio lança', () => {
  const store = makeStore([]);
  assert.throws(() => upsertContextComment(REF, 'briefing', '', { gateway: store.gateway }));
  assert.throws(() => upsertContextComment(REF, 'briefing', '   ', { gateway: store.gateway }));
  assert.throws(() => upsertContextComment(REF, 'briefing', null, { gateway: store.gateway }));
  assert.throws(() => upsertContextComment(REF, 'briefing', 42, { gateway: store.gateway }));
});

test('Caso 12: section inválida lança', () => {
  const store = makeStore([]);
  assert.throws(() => upsertContextComment(REF, 'a b', 'payload', { gateway: store.gateway }));
  assert.throws(() => upsertContextComment(REF, '', 'payload', { gateway: store.gateway }));
});

test('Caso 12: ref malformado lança (via parseRef)', () => {
  const store = makeStore([]);
  assert.throws(() => upsertContextComment('não-e-um-ref', 'briefing', 'payload', { gateway: store.gateway }));
  assert.throws(() => upsertContextComment('acme/repo', 'briefing', 'payload', { gateway: store.gateway }));
});

test('Caso 12: applyContextWrite lança se mutator não for função', () => {
  const store = makeStore([]);
  assert.throws(() => applyContextWrite(REF, 'briefing', 'não é função', { gateway: store.gateway }));
});

// ─── Contrato D-01 — o PATCH nunca deriva do read estável (list) ─────────────

test('regra dura: applyContextWrite NUNCA usa gateway.list()[].body para derivar o PATCH', () => {
  const store = makeStore([{ id: 1, body: renderContextComment('briefing', 'payload real') }]);

  // gateway.list() retorna um body INTENCIONALMENTE diferente do body real do
  // store — só o `id` de `existing` deve ser usado a partir daqui.
  const gateway = {
    ...store.gateway,
    list: () => [{
      id: 1,
      body: renderContextComment('briefing', 'ISCA — não deve influenciar o PATCH'),
      user: { login: 'someone' },
    }],
  };

  const result = upsertContextComment(REF, 'briefing', 'payload novo', { gateway });

  assert.equal(result.result, 'updated');
  assert.ok(!store.comments[0].body.includes('ISCA'), 'PATCH foi derivado do read estável (list), não do fresh (get)!');
  assert.equal(extractContextPayload(store.comments[0].body), 'payload novo');
});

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
  editContext,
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

// ─── editContext (TG-07/#52) — mutação PRESERVADORA sob D-01/CTX-006 ─────────

/**
 * Mutator observável e idempotente para os casos concorrentes (padrão sugerido
 * pelo playbook do TG-07): anexa `line` só se ainda ausente do payload atual.
 * `p === null` (comentário inexistente) → `line` vira o payload inicial.
 */
const addLine = (line) => (p) => (p === null ? line : p.includes(line) ? p : `${p}\n${line}`);

/**
 * Store com um comentário 'briefing' = 'base' e um clobber concorrente
 * agendado no `patch`: na 1ª chamada de patch, IMEDIATAMENTE após ela (antes
 * do read-back), o body real é sobrescrito por `clobberPayload` — simula B
 * pousando entre o PATCH de A e o read-back de verificação de A.
 *
 * `clobberPayload` default `'base\nlinha-B'` DESCARTA a escrita de A (linha-A):
 * o read-back de A falha (linha-A sumiu) e o retry re-escreve → prova o 2º PATCH
 * (Caso 2). Passe `'base\nlinha-A\nlinha-B'` para PRESERVAR linha-A: aí o retry vê
 * um body que já a contém, e só um mutator idempotente evita duplicá-la (Caso 3).
 */
function makeClobberStore(clobberPayload = 'base\nlinha-B') {
  const store = makeStore([{ id: 1, body: renderContextComment('briefing', 'base') }]);
  const realPatch = store.gateway.patch;
  let clobbered = false;
  store.gateway.patch = (id, newBody) => {
    const result = realPatch(id, newBody);
    if (!clobbered) {
      clobbered = true;
      const c = store.comments.find((x) => x.id === id);
      c.body = renderContextComment('briefing', clobberPayload);
    }
    return result;
  };
  return store;
}

test('editContext Caso 1 (CTX-006): lost-update clássico — mutator recebe o get fresco, nunca o list estável', () => {
  const store = makeStore([{ id: 1, body: renderContextComment('briefing', 'base') }]);

  // B já escreveu concorrentemente: o body REAL do comentário já contém a
  // linha de B...
  store.comments[0].body = renderContextComment('briefing', 'base\nlinha-B');

  // ...mas o list() (só usado para localizar a âncora) devolve o body STALE
  // anterior à escrita de B — um PATCH derivado dele perderia linha-B.
  const realList = store.gateway.list;
  store.gateway.list = () => realList().map((c) => ({ ...c, body: renderContextComment('briefing', 'base') }));

  const result = editContext(REF, 'briefing', addLine('linha-A'), { gateway: store.gateway });

  assert.equal(result.result, 'updated');
  const finalPayload = extractContextPayload(store.comments[0].body);
  assert.ok(finalPayload.includes('linha-B'), 'linha-B (escrita concorrente, vista pelo get fresco) deve sobreviver');
  assert.ok(finalPayload.includes('linha-A'), 'linha-A (do mutator) deve estar presente');
});

test('editContext Caso 2: clobber entre patch e read-back → retry re-invoca o mutator sobre o body do concorrente (patchCount=2)', () => {
  const store = makeClobberStore();

  const result = editContext(REF, 'briefing', addLine('linha-A'), { gateway: store.gateway });

  assert.equal(result.result, 'updated');
  assert.equal(store.patchCount, 2);
  const finalPayload = extractContextPayload(store.comments[0].body);
  assert.ok(finalPayload.includes('linha-A'), 'contribuição de A deve estar no body final');
  assert.ok(finalPayload.includes('linha-B'), 'contribuição do concorrente B deve estar no body final');
});

test('editContext Caso 3: mutator idempotente re-invocado no retry não duplica linha-A', () => {
  // Clobber que PRESERVA linha-A: no retry, o get fresco (`base\nlinha-A\nlinha-B`)
  // JÁ contém linha-A. Só um mutator idempotente (addLine anexa se ausente) evita
  // re-anexá-la — um mutator ingênuo (`p => p + '\nlinha-A'`) produziria occurrences=2
  // e reprovaria este assert. Com o clobber que descarta linha-A (Caso 2) o teste
  // seria tautológico (occurrences=1 mesmo sem idempotência).
  const store = makeClobberStore('base\nlinha-A\nlinha-B');

  editContext(REF, 'briefing', addLine('linha-A'), { gateway: store.gateway });

  const finalPayload = extractContextPayload(store.comments[0].body);
  const occurrences = finalPayload.split('linha-A').length - 1;
  assert.equal(occurrences, 1, 'linha-A não deve ser duplicada pela re-invocação do mutator no retry (idempotência)');
});

test('editContext Caso 4: mutator retorna null → skip sem PATCH; string vazia → lança', () => {
  const store = makeStore([{ id: 1, body: renderContextComment('briefing', 'base') }]);

  const skipResult = editContext(REF, 'briefing', () => null, { gateway: store.gateway });
  assert.equal(skipResult.result, 'skipped');
  assert.equal(skipResult.action, 'skip');
  assert.equal(store.patchCount, 0);

  assert.throws(() => editContext(REF, 'briefing', () => '', { gateway: store.gateway }));
});

test('editContext Caso 5: sem comentário existente → mutator(null) cria comentário', () => {
  const store = makeStore([]);

  const result = editContext(REF, 'briefing', addLine('linha-inicial'), { gateway: store.gateway });

  assert.equal(result.result, 'created');
  assert.equal(store.createCount, 1);
  assert.equal(store.comments.length, 1);
  assert.ok(store.comments[0].body.includes(buildContextMarker('briefing')));
  assert.equal(extractContextPayload(store.comments[0].body), 'linha-inicial');
});

test('editContext Caso 6: dry-run em create/update/skip — zero writes, action/body previstos', () => {
  // dry-run create
  const storeCreate = makeStore([]);
  const createResult = editContext(REF, 'briefing', addLine('linha-1'), { dryRun: true, gateway: storeCreate.gateway });
  assert.equal(createResult.result, 'dry-run');
  assert.equal(createResult.action, 'create');
  assert.equal(createResult.body, renderContextComment('briefing', 'linha-1'));
  assert.equal(storeCreate.createCount, 0);
  assert.equal(storeCreate.patchCount, 0);

  // dry-run update
  const storeUpdate = makeStore([{ id: 1, body: renderContextComment('briefing', 'base') }]);
  const updateResult = editContext(REF, 'briefing', addLine('linha-2'), { dryRun: true, gateway: storeUpdate.gateway });
  assert.equal(updateResult.result, 'dry-run');
  assert.equal(updateResult.action, 'update');
  assert.equal(updateResult.body, renderContextComment('briefing', 'base\nlinha-2'));
  assert.equal(storeUpdate.createCount, 0);
  assert.equal(storeUpdate.patchCount, 0);

  // dry-run skip (mutator decide não escrever)
  const storeSkip = makeStore([{ id: 1, body: renderContextComment('briefing', 'base') }]);
  const skipResult = editContext(REF, 'briefing', () => null, { dryRun: true, gateway: storeSkip.gateway });
  assert.equal(skipResult.action, 'skip');
  assert.equal(skipResult.body, null);
  assert.equal(storeSkip.createCount, 0);
  assert.equal(storeSkip.patchCount, 0);
});

/**
 * test/journal-concurrency.test.mjs — contrato de concorrência do diário (TG-03/CTX-006)
 *
 * Prova, via seam injetável (gateway em memória, zero rede), que `appendJournalEntry`
 * NUNCA deriva o PATCH de um read estável — sempre de `deriveNextJournalBody(fresh, ...)`,
 * onde `fresh` vem de um `getIssueComment` (gateway.get) imediatamente anterior ao write,
 * dentro de um loop verify-and-retry (ver decisions.md D-01).
 *
 * 6 casos:
 *   1. lost-update clássico — B escreve entre o read inicial e o write de A.
 *   2. clobber REAL entre patch e read-back (A some) — A detecta e re-tenta.
 *   2b. append BENIGNO entre patch e read-back (A preservado) — sucesso sem
 *       retry NEM duplicata (regressão do read-back por igualdade estrita).
 *   3. idempotência — entrada duplicada não gera PATCH.
 *   4. criação — sem comentário-diário existente, cria via POST.
 *   5. não-convergência — clobber a cada tentativa → fail-loud (throw).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  appendJournalEntry,
  renderJournalEntry,
  JOURNAL_HEADER,
  JOURNAL_MARKER,
} from '../src/github/lib/journal.mjs';

const REPO_OWNER = 'acme';
const REPO_NAME = 'repo';
const ISSUE_NUMBER = 48;
const LOGIN = 'implementor-bot';

/**
 * Store em memória que implementa o gateway (list/get/create/patch) sobre um
 * único comentário-diário compartilhado. `patchCount` conta PATCHes emitidos
 * (usado para provar idempotência — Caso 3).
 *
 * @param {string} [initialBody] — body inicial do comentário-diário (undefined = não existe)
 */
function makeStore(initialBody) {
  let nextId = 1;
  const comment = initialBody === undefined
    ? null
    : { id: nextId++, body: initialBody, user: { login: LOGIN } };

  const store = {
    comment,
    createCount: 0,
    patchCount: 0,
    getCount: 0,
  };

  store.gateway = {
    list: () => (store.comment ? [store.comment] : []),
    get: (id) => {
      store.getCount += 1;
      assert.equal(id, store.comment.id, 'get: id inesperado');
      return { id: store.comment.id, body: store.comment.body, user: store.comment.user };
    },
    create: (entryText) => {
      store.createCount += 1;
      const body = `${JOURNAL_HEADER}\n${JOURNAL_MARKER}\n\n${entryText}`;
      store.comment = { id: nextId++, body, user: { login: LOGIN } };
      return { id: store.comment.id, html_url: `https://example.test/comments/${store.comment.id}` };
    },
    patch: (id, newBody) => {
      store.patchCount += 1;
      assert.equal(id, store.comment.id, 'patch: id inesperado');
      store.comment = { ...store.comment, body: newBody };
      return { id: store.comment.id, html_url: `https://example.test/comments/${store.comment.id}` };
    },
  };

  return store;
}

const BASE_BODY = [
  JOURNAL_HEADER,
  JOURNAL_MARKER,
  '',
  '### 2026-07-10 · spec',
  'planejado',
  '',
].join('\n');

// ─── Caso 1 — lost-update clássico (regressão do bug) ─────────────────────────

test('Caso 1: lost-update clássico — B escreve entre o read inicial e o write de A (nenhuma escrita perdida)', () => {
  const store = makeStore(BASE_BODY);

  const entryA = { date: '2026-07-13', stage: 'implementing', text: 'entrada de A' };
  const entryB = { date: '2026-07-13', stage: 'review', text: 'entrada de B' };

  // Intercepta o PRIMEIRO gateway.get() (o re-fetch-antes-do-write de A) e, antes
  // de retornar, dispara o append COMPLETO de B (list->get->patch) diretamente
  // sobre o store — simula o interleaving: B corre inteiramente entre o read
  // inicial de A (list, no passo 1 de appendJournalEntry) e o write de A.
  const realGet = store.gateway.get;
  let bHasRun = false;
  store.gateway.get = (id) => {
    if (!bHasRun) {
      bHasRun = true;
      // B roda seu próprio ciclo completo (via appendJournalEntry) usando o
      // MESMO store (gateway real, sem interceptação) — escreve e retorna.
      const resultB = appendJournalEntry(REPO_OWNER, REPO_NAME, ISSUE_NUMBER, entryB, LOGIN, {
        list: () => (store.comment ? [store.comment] : []),
        get: realGet,
        create: store.gateway.create,
        patch: store.gateway.patch,
      });
      assert.equal(resultB.result, 'appended');
    }
    return realGet(id);
  };

  const resultA = appendJournalEntry(REPO_OWNER, REPO_NAME, ISSUE_NUMBER, entryA, LOGIN, store.gateway);

  assert.equal(resultA.result, 'appended');
  // O PATCH final (o body armazenado) contém AMBAS as entradas — nenhuma perdida.
  assert.ok(store.comment.body.includes(renderJournalEntry(entryA)), 'entrada de A ausente — lost-update!');
  assert.ok(store.comment.body.includes(renderJournalEntry(entryB)), 'entrada de B ausente — lost-update!');
  // Prova que o body do PATCH de A NÃO veio do read estável do passo 1 (que não
  // continha a entrada de B): se tivesse vindo do snapshot estável, a entrada de
  // B teria sido sobrescrita/perdida pelo PATCH cego de A.
  assert.equal(store.patchCount, 2); // 1 de B + 1 de A (convergiu na 1ª tentativa de A)
});

// ─── Caso 2 — clobber entre patch e read-back (janela estreita) ──────────────

test('Caso 2: clobber entre patch e read-back — A detecta e faz retry até convergir', () => {
  const store = makeStore(BASE_BODY);

  const entryA = { date: '2026-07-13', stage: 'implementing', text: 'entrada de A' };
  const entryB = { date: '2026-07-13', stage: 'review', text: 'entrada de B' };

  const realPatch = store.gateway.patch;
  let bHasClobbered = false;
  store.gateway.patch = (id, newBody) => {
    const result = realPatch(id, newBody);
    // Logo após o PATCH de A, e ANTES do read-back de verificação de A, B
    // sobrescreve o comentário com seu próprio append (sobre o body pré-A).
    if (!bHasClobbered) {
      bHasClobbered = true;
      const preAAppend = `${BASE_BODY.trimEnd()}\n\n${renderJournalEntry(entryB)}`;
      store.comment = { ...store.comment, body: preAAppend };
    }
    return result;
  };

  const resultA = appendJournalEntry(REPO_OWNER, REPO_NAME, ISSUE_NUMBER, entryA, LOGIN, store.gateway);

  assert.equal(resultA.result, 'appended');
  assert.ok(store.comment.body.includes(renderJournalEntry(entryA)), 'entrada de A ausente após retry — não convergiu!');
  assert.ok(store.comment.body.includes(renderJournalEntry(entryB)), 'entrada de B foi perdida no clobber!');
  // 2 tentativas: a 1ª foi clobbered (read-back não bateu), a 2ª convergiu.
  assert.equal(store.patchCount, 2);
});

// ─── Caso 3 — idempotência preservada ─────────────────────────────────────────

test('Caso 3: entrada idêntica à última → skipped, zero PATCH emitido', () => {
  const bodyComUltimaEntrada = [
    JOURNAL_HEADER,
    JOURNAL_MARKER,
    '',
    '### 2026-07-13 · implementing',
    'mesma nota',
    '',
  ].join('\n');
  const store = makeStore(bodyComUltimaEntrada);

  const entry = { date: '2026-07-13', stage: 'implementing', text: 'mesma nota' };
  const result = appendJournalEntry(REPO_OWNER, REPO_NAME, ISSUE_NUMBER, entry, LOGIN, store.gateway);

  assert.equal(result.result, 'skipped');
  assert.equal(store.patchCount, 0);
  assert.equal(store.createCount, 0);
});

// ─── Caso 4 — criação (sem comentário-diário existente) ───────────────────────

test('Caso 4: sem comentário-diário existente → create() chamado uma vez, patch() zero', () => {
  const store = makeStore(undefined); // nenhum comentário existe ainda

  const entry = { date: '2026-07-13', stage: 'spec', text: 'primeira entrada' };
  const result = appendJournalEntry(REPO_OWNER, REPO_NAME, ISSUE_NUMBER, entry, LOGIN, store.gateway);

  assert.equal(result.result, 'created');
  assert.equal(store.createCount, 1);
  assert.equal(store.patchCount, 0);
  assert.ok(store.comment.body.includes(renderJournalEntry(entry)));
  assert.ok(store.comment.body.includes(JOURNAL_MARKER));
});

// ─── Regra dura: o PATCH nunca é derivado de um read estável ─────────────────

test('regra dura: appendJournalEntry NUNCA usa gateway.list()[].body para derivar o PATCH', () => {
  const store = makeStore(BASE_BODY);
  const entry = { date: '2026-07-13', stage: 'implementing', text: 'nota qualquer' };

  // gateway.list() retorna um body INTENCIONALMENTE diferente do body real do
  // store — só o `id`/`user.login` de `existing` deve ser usado a partir daqui.
  // Se appendJournalEntry usasse existing.body (do list) para o PATCH, o body
  // resultante conteria "ISCA — não deve aparecer no PATCH".
  const gateway = {
    ...store.gateway,
    list: () => [{
      id: store.comment.id,
      body: `${JOURNAL_HEADER}\n${JOURNAL_MARKER}\n\nISCA — não deve aparecer no PATCH`,
      user: { login: LOGIN },
    }],
  };

  const result = appendJournalEntry(REPO_OWNER, REPO_NAME, ISSUE_NUMBER, entry, LOGIN, gateway);

  assert.equal(result.result, 'appended');
  assert.ok(!store.comment.body.includes('ISCA'), 'PATCH foi derivado do read estável (list), não do fresh (get)!');
  assert.ok(store.comment.body.includes(BASE_BODY.trim().split('\n').at(-2))); // conteúdo original preservado
  assert.ok(store.comment.body.includes(renderJournalEntry(entry)));
});

// ─── Caso 2b — append BENIGNO entre patch e read-back (regressão do read-back estrito) ─

test('Caso 2b: append concorrente BENIGNO (preserva A) entre patch e read-back → sucesso sem retry NEM duplicata', () => {
  const store = makeStore(BASE_BODY);

  const entryA = { date: '2026-07-13', stage: 'implementing', text: 'entrada de A' };
  const entryB = { date: '2026-07-13', stage: 'review', text: 'entrada de B' };

  const realPatch = store.gateway.patch;
  let bHasAppended = false;
  store.gateway.patch = (id, newBody) => {
    const result = realPatch(id, newBody); // A escreve BASE+A
    // Logo após o PATCH de A e ANTES do read-back de A, B faz um append BENIGNO
    // POR CIMA (preserva a entrada de A) — o interleaving amigável. Igualdade
    // estrita (bug) trataria isso como clobber → retry → A re-anexada (duplicata).
    if (!bHasAppended) {
      bHasAppended = true;
      const benign = `${store.comment.body.trimEnd()}\n\n${renderJournalEntry(entryB)}`;
      store.comment = { ...store.comment, body: benign };
    }
    return result;
  };

  const resultA = appendJournalEntry(REPO_OWNER, REPO_NAME, ISSUE_NUMBER, entryA, LOGIN, store.gateway);

  assert.equal(resultA.result, 'appended');
  // A entrada de A aparece EXATAMENTE UMA VEZ — o append benigno não pode disparar
  // retry (que re-anexaria A). Contenção retorna 'appended' no 1º read-back.
  const marker = renderJournalEntry(entryA).trimEnd();
  const occA = store.comment.body.split(marker).length - 1;
  assert.equal(occA, 1, 'entrada de A DUPLICADA — read-back não usou contenção');
  assert.ok(store.comment.body.includes(renderJournalEntry(entryB)), 'entrada de B ausente');
  assert.equal(store.patchCount, 1); // só o PATCH de A; converge sem retry
});

// ─── Caso 5 — não-convergência → fail-loud ────────────────────────────────────

test('Caso 5: clobber a cada tentativa (A some sempre) → lança fail-loud após MAX_APPEND_ATTEMPTS', () => {
  const store = makeStore(BASE_BODY);

  const entryA = { date: '2026-07-13', stage: 'implementing', text: 'entrada de A' };
  const entryX = { date: '2026-07-13', stage: 'other', text: 'clobber persistente' };

  const realPatch = store.gateway.patch;
  store.gateway.patch = (id, newBody) => {
    const result = realPatch(id, newBody);
    // A CADA patch de A, um clobber remove a entrada de A (body volta a BASE+X,
    // sem A) — força o read-back por contenção a falhar em TODAS as tentativas.
    store.comment = { ...store.comment, body: `${BASE_BODY.trimEnd()}\n\n${renderJournalEntry(entryX)}` };
    return result;
  };

  assert.throws(
    () => appendJournalEntry(REPO_OWNER, REPO_NAME, ISSUE_NUMBER, entryA, LOGIN, store.gateway),
    /não convergiu/,
  );
  assert.equal(store.patchCount, 3); // MAX_APPEND_ATTEMPTS tentativas, todas clobbered
});

/**
 * github/lib/context-write.mjs — escrita idempotente de comentários de contexto (TG-06/CTX-009)
 *
 * Ancora cada seção de contexto (ex.: "briefing", "handoff") num comentário HTML
 * marcado por `<!-- prismanage:ctx section=<section> -->` (D-02 — 4º namespace de
 * marcador, emitido/reconhecido EXCLUSIVAMENTE via markers.mjs — CTX-002). Diferente
 * do diário (journal.mjs), que é por-autor, o comentário de contexto é POR SEÇÃO —
 * sem filtro de autor: qualquer escritor que faça upsert da mesma seção atualiza o
 * MESMO comentário.
 *
 * `upsertContextComment` é substituição DECLARATIVA idempotente: o payload é o
 * estado final desejado da seção. A primitiva compartilhada `applyContextWrite`
 * (nasce aqui, consumida também por `editContext` do TG-07/#52) suporta ainda
 * mutação preservadora (ler-transformar-escrever) via `mutator`.
 *
 * Camada 2 (como journal.mjs): recebe `ref` por parâmetro, NÃO importa config.mjs.
 * Módulo SÍNCRONO — consome os 4 primitivos de journal.mjs (via ghCli), não o
 * transport async de context-read.mjs.
 *
 * Contrato de concorrência (D-01, herdado por TG-06/TG-07 — ver decisions.md): todo
 * write read-mutate-write re-busca (GET barato) IMEDIATAMENTE antes do PATCH e nunca
 * deriva o body do PATCH de um read estável (`gateway.list()`). O GitHub não expõe
 * If-Match/CAS atômico em PATCH de comentário — a janela TOCTOU é reduzida e bounded
 * por um loop verify-and-retry (`MAX_WRITE_ATTEMPTS`), nunca eliminada. Diferente do
 * diário (append, read-back por CONTENÇÃO), aqui a semântica é REPLACE: read-back por
 * IGUALDADE normalizada (`normalizeBody`).
 *
 * Janelas residuais (D-01/D-02 — não elimináveis nesta plataforma, documentadas, não
 * "consertadas"):
 *   (i) write concorrente entre o `fresh` (GET) e o PATCH desta chamada: se pousar
 *       DEPOIS do PATCH desta chamada, é sobrescrito sem detecção — bounded pela
 *       estreiteza da janela, não zerado;
 *   (ii) duas criações simultâneas (sem comentário existente ainda) podem gerar
 *       comentário duplicado — `findContextComment` passa a convergir no primeiro;
 *       reconciliação fica fora de escopo.
 */

import { buildMarker, parseMarker, markerRegex } from './markers.mjs';
import {
  listIssueComments,
  getIssueComment,
  createIssueComment,
  patchIssueComment,
  MAX_APPEND_ATTEMPTS,
} from './journal.mjs';
import { parseRef } from './context-read.mjs';

// ─── Constantes ───────────────────────────────────────────────────────────────

export const CONTEXT_NAMESPACE = 'ctx';
export const CONTEXT_HEADER_PREFIX = '## 🧭 Contexto — ';
export const CONTEXT_BODY_LIMIT = 65536;
/** Mesmo bound D-01 do diário — fonte única, sem constante nova. */
export const MAX_WRITE_ATTEMPTS = MAX_APPEND_ATTEMPTS;

const SECTION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

// ─── Funções puras (testáveis sem rede) ──────────────────────────────────────

/**
 * Valida o formato de `section`: 1-64 chars, `[A-Za-z0-9._-]`, começando por
 * alfanumérico. Espaço, `=` inicial ou `-->` corromperiam o parse do marcador.
 * @param {string} section
 * @throws {Error} com a regra, se `section` não casar o formato exigido
 */
export function assertValidSection(section) {
  if (typeof section !== 'string' || !SECTION_RE.test(section)) {
    throw new Error(
      `context-write: section inválida "${section}" — deve casar /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/ ` +
      '(1 a 64 caracteres, começando por alfanumérico, apenas letras/dígitos/"."/"_"/"-").',
    );
  }
}

/**
 * Constrói o marcador canônico de uma seção de contexto — via markers.mjs (CTX-002).
 * @param {string} section
 * @returns {string} ex.: '<!-- prismanage:ctx section=briefing -->'
 */
export function buildContextMarker(section) {
  assertValidSection(section);
  return buildMarker(CONTEXT_NAMESPACE, { attrs: { section } });
}

/**
 * Normaliza um body para comparação de igualdade (idempotência e read-back):
 * tolera CRLF↔LF e whitespace à direita (normalizações benignas do GitHub),
 * nada além disso.
 * @param {string} s
 * @returns {string}
 */
export function normalizeBody(s) {
  return String(s).replace(/\r\n/g, '\n').trimEnd();
}

/**
 * Verifica se um body de comentário de contexto ultrapassa o limite de 65536
 * chars do comentário do GitHub. Lança Error se ultrapassar.
 *
 * Mensagem própria de contexto — checkJournalBodyLength (journal.mjs) tem
 * mensagem específica de diário e o arquivo está congelado; a duplicação de
 * 4 linhas aqui é deliberada.
 * @param {string} body
 * @throws {Error} se body.length > CONTEXT_BODY_LIMIT
 */
export function checkContextBodyLength(body) {
  if (body.length > CONTEXT_BODY_LIMIT) {
    throw new Error(
      `Contexto: comentário atingiria ${body.length} caracteres, acima do limite de ` +
      `${CONTEXT_BODY_LIMIT} do comentário do GitHub.`,
    );
  }
}

/**
 * Renderiza o body completo de um comentário de contexto (formato on-disk):
 *   `<header> \n <marcador> \n\n <payload trimado>` (sem newline final).
 * `payload` é trimado; payload vazio/não-string lança (apagar comentário de
 * contexto está fora de escopo).
 * @param {string} section
 * @param {string} payload
 * @returns {string}
 * @throws {Error} se section inválida ou payload vazio/não-string
 */
export function renderContextComment(section, payload) {
  if (typeof payload !== 'string' || payload.trim() === '') {
    throw new Error(
      'context-write: payload deve ser markdown não-vazio (apagar comentário de contexto está fora de escopo).',
    );
  }
  const marker = buildContextMarker(section);
  return `${CONTEXT_HEADER_PREFIX}${section}\n${marker}\n\n${payload.trim()}`;
}

/**
 * Inverso de renderContextComment: retorna o slice do body APÓS o 1º marcador
 * ctx (markerRegex('ctx')), trimado. Sem marcador ctx no body → null. Puro.
 * Round-trip garantido: extractContextPayload(renderContextComment(s, p)) === String(p).trim().
 * @param {string} body
 * @returns {string|null}
 */
export function extractContextPayload(body) {
  if (typeof body !== 'string') return null;
  const m = markerRegex(CONTEXT_NAMESPACE).exec(body);
  if (!m) return null;
  return body.slice(m.index + m[0].length).trim();
}

/**
 * Primeiro comentário cujo body tem marcador ctx com attrs.section === section
 * (parseMarker + igualdade EXATA de string — 'brief' não casa 'briefing').
 * Sem filtro de autor. Nada encontrado → null. Puro.
 * @param {Array<{ id: number, body: string, user?: { login: string } }>} comments
 * @param {string} section
 * @returns {{ id: number, body: string, user?: object }|null}
 */
export function findContextComment(comments, section) {
  for (const c of comments ?? []) {
    if (typeof c.body !== 'string') continue;
    const marker = parseMarker(CONTEXT_NAMESPACE, c.body);
    if (marker && marker.attrs.section === section) return c;
  }
  return null;
}

// ─── Gateway real (default) — seam injetável, mesmo padrão de journal.mjs ─────

/**
 * Gateway real (default) — encapsula os 4 primitivos de journal.mjs atrás de
 * uma interface uniforme e injetável (mesma forma do gateway do diário). O
 * `create` aqui recebe o body COMPLETO já renderizado (diferente do `create`
 * do diário, que recebe só `entryText` e envolve com header/marker por dentro).
 * @param {string} owner
 * @param {string} repo
 * @param {number} issueNumber
 * @returns {{ list: () => Array<object>, get: (id: number) => object,
 *             create: (body: string) => object, patch: (id: number, body: string) => object }}
 */
function defaultGateway(owner, repo, issueNumber) {
  return {
    list: () => listIssueComments(owner, repo, issueNumber),
    get: (id) => getIssueComment(owner, repo, id),
    create: (body) => createIssueComment(owner, repo, issueNumber, body),
    patch: (id, body) => patchIssueComment(owner, repo, id, body),
  };
}

// ─── applyContextWrite (primitiva compartilhada TG-06/TG-07) ─────────────────

/**
 * PRIMITIVA COMPARTILHADA de escrita ancorada (TG-06 e TG-07 — não duplicar).
 *
 * @param {string} ref — "owner/repo#123" (via parseRef)
 * @param {string} section
 * @param {(currentPayload: string|null) => (string|null|undefined)} mutator
 *   recebe o payload FRESCO (null se o comentário não existe); retorna o novo
 *   payload (string não-vazia) OU null/undefined para não escrever; PODE ser
 *   re-invocado com payload mais fresco a cada retry (contrato D-01).
 * @param {{ dryRun?: boolean, gateway?: { list: Function, get: Function, create: Function, patch: Function } }} [opts]
 * @returns {{ result: 'created'|'updated'|'skipped'|'dry-run', action: 'create'|'update'|'skip',
 *             commentId: number|null, url: string|null, body: string|null }}
 * @throws {Error} se ref/section/mutator inválidos, body > CONTEXT_BODY_LIMIT, ou
 *   concorrência não convergir após MAX_WRITE_ATTEMPTS (fail-loud, como o diário).
 */
export function applyContextWrite(ref, section, mutator, { dryRun = false, gateway } = {}) {
  assertValidSection(section);
  if (typeof mutator !== 'function') {
    throw new Error('context-write: mutator deve ser uma função.');
  }
  const { owner, repo, issueNumber } = parseRef(ref);
  const gw = gateway ?? defaultGateway(owner, repo, issueNumber);

  // O list() roda UMA vez, só para localizar a âncora. O body vindo dele é
  // STALE por definição: NUNCA alimenta um PATCH.
  const comments = gw.list();
  const existing = findContextComment(comments, section);

  if (!existing) {
    const next = mutator(null);
    if (next == null) {
      return {
        result: dryRun ? 'dry-run' : 'skipped',
        action: 'skip',
        commentId: null,
        url: null,
        body: null,
      };
    }
    const body = renderContextComment(section, next);
    checkContextBodyLength(body);
    if (dryRun) {
      return { result: 'dry-run', action: 'create', commentId: null, url: null, body };
    }
    // POST não tem janela de lost-update.
    const created = gw.create(body);
    return { result: 'created', action: 'create', commentId: created.id, url: created.html_url ?? null, body };
  }

  let patched = false;
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
    // Re-fetch IMEDIATAMENTE ANTES do write — nunca `existing.body` (stale, do list).
    const fresh = gw.get(existing.id).body;
    const current = extractContextPayload(fresh);
    const next = mutator(current);

    if (next == null) {
      return {
        result: patched ? 'updated' : 'skipped',
        action: patched ? 'update' : 'skip',
        commentId: existing.id,
        url: null,
        body: null,
      };
    }

    const nextBody = renderContextComment(section, next);
    checkContextBodyLength(nextBody);

    // No-op check (idempotência CTX-009): payload já é o estado atual.
    if (normalizeBody(nextBody) === normalizeBody(fresh)) {
      return {
        result: patched ? 'updated' : 'skipped',
        action: patched ? 'update' : 'skip',
        commentId: existing.id,
        url: null,
        body: null,
      };
    }

    if (dryRun) {
      // dry-run NUNCA chega a create/patch — só list()+get(), leituras.
      return { result: 'dry-run', action: 'update', commentId: existing.id, url: null, body: nextBody };
    }

    const res = gw.patch(existing.id, nextBody);
    patched = true;

    // Read-back (verify) por IGUALDADE normalizada (semântica REPLACE — diferente
    // da contenção do diário, que é append). Mismatch = escritor concorrente pousou
    // depois → próximo giro re-busca `fresh` (já com a escrita dele) e RE-INVOCA o
    // mutator sobre ela.
    const after = gw.get(existing.id).body;
    if (normalizeBody(after) === normalizeBody(nextBody)) {
      return { result: 'updated', action: 'update', commentId: existing.id, url: res.html_url ?? null, body: nextBody };
    }
  }

  throw new Error(
    `Contexto: concorrência não convergiu após ${MAX_WRITE_ATTEMPTS} tentativas (comentário #${existing.id}, section "${section}").`,
  );
}

// ─── upsertContextComment (CTX-009) ──────────────────────────────────────────

/**
 * CTX-009 — upsert declarativo: `payload` (string markdown não-vazia; senão
 * lança) é o estado final desejado. Delega: applyContextWrite(ref, section,
 * () => payload, opts). Idempotência emerge do no-op check da primitiva
 * (payload igual → 'skipped', zero PATCH).
 *
 * @param {string} ref — "owner/repo#123"
 * @param {string} section
 * @param {string} payload — markdown não-vazio; estado final desejado da seção
 * @param {{ dryRun?: boolean, gateway?: object }} [opts]
 * @returns {{ result: 'created'|'updated'|'skipped'|'dry-run', action: 'create'|'update'|'skip',
 *             commentId: number|null, url: string|null, body: string|null }}
 */
export function upsertContextComment(ref, section, payload, opts = {}) {
  // Validação explícita aqui (não só em renderContextComment): o mutator
  // genérico de applyContextWrite trata `next == null` como "decidiu não
  // escrever" (skip silencioso) — mas o contrato do upsert é "payload SEMPRE
  // não-vazio, senão lança". payload === null/undefined cairia no caminho de
  // skip da primitiva em vez de lançar; esta checagem fecha essa lacuna.
  if (typeof payload !== 'string' || payload.trim() === '') {
    throw new Error(
      'context-write: upsertContextComment exige payload markdown não-vazio (payload é o estado final desejado, não pode "decidir não escrever").',
    );
  }
  return applyContextWrite(ref, section, () => payload, opts);
}

// ─── editContext (TG-07/#52) ─────────────────────────────────────────────────

/**
 * editContext — mutação PRESERVADORA do comentário de contexto ancorado por
 * (issue, section), sob o contrato de concorrência D-01 (CTX-006) via
 * applyContextWrite (TG-06) — NENHUMA lógica de fetch/âncora/loop própria.
 *
 * Divisão semântica do módulo (estampar no doc):
 *   - upsertContextComment = substituição DECLARATIVA (payload = estado final);
 *     entre dois "donos" da mesma seção, o último estado declarado vence por design.
 *   - editContext = mutação PRESERVADORA (ler-transformar-escrever); é o caminho
 *     obrigatório quando o novo conteúdo DEPENDE do atual — o contrato D-01
 *     garante que a escrita do concorrente entra como INPUT do mutator, nunca
 *     é sobrescrita a partir de um read estável.
 *
 * @param {string} ref — "owner/repo#123" (parseRef)
 * @param {string} section — seção-âncora (assertValidSection)
 * @param {(currentPayload: string|null) => string|null|undefined} mutator
 *   - recebe o payload FRESCO (re-fetch imediatamente antes do write; null se o
 *     comentário ainda não existe — nesse caso, retornar string CRIA o comentário);
 *   - retorna o novo payload (string não-vazia) para escrever, ou null/undefined
 *     para não escrever nada (skip);
 *   - PODE ser re-invocado com payload mais fresco a cada retry do loop D-01 —
 *     escreva mutators IDEMPOTENTES (aplicar 2× = aplicar 1×; ex.: append de linha
 *     só se ausente);
 *   - NUNCA vê header/marcador — a ancoragem é do módulo; o mutator não consegue
 *     corromper o marcador. Retorno string vazia/whitespace lança (apagar
 *     comentário de contexto está fora de escopo).
 * @param {{ dryRun?: boolean, gateway?: object }} [opts] — mesmo contrato de
 *   applyContextWrite; dryRun nunca emite create/patch.
 * @returns mesmo shape de applyContextWrite:
 *   {{ result: 'created'|'updated'|'skipped'|'dry-run',
 *      action: 'create'|'update'|'skip',
 *      commentId: number|null, url: string|null, body: string|null }}
 * @throws mutator não-função (fail-loud com mensagem clara); demais throws
 *   herdados da primitiva (ref/section inválidos, limite 65536, não-convergência
 *   após MAX_WRITE_ATTEMPTS).
 */
export function editContext(ref, section, mutator, opts = {}) {
  if (typeof mutator !== 'function') {
    throw new Error('editContext: mutator deve ser uma função (currentPayload) => novoPayload|null');
  }
  return applyContextWrite(ref, section, mutator, opts);
}

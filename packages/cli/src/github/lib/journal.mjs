/**
 * github/lib/journal.mjs — Diário de implementação mantido como comentário fixo na issue
 *
 * Cada issue tem UM comentário-diário identificado pelo marker HTML
 * `<!-- prismanage:journal -->`. Entradas são acrescentadas ao final do body
 * existente (append), nunca recriadas.
 *
 * Camada 2: recebe owner/repo como parâmetros — NÃO importa config.mjs.
 * Camada 3 (github.mjs) injeta owner/repo/login e re-exporta as funções.
 *
 * Funções puras (sem rede): renderJournalEntry, hasJournalMarker, isLastEntryDuplicate,
 *                            parsePaginatedSlurp, checkJournalBodyLength, deriveNextJournalBody
 * Funções com rede: appendJournalEntry, getIssueComment
 *
 * Contrato de concorrência (TG-03/CTX-006, ver decisions.md D-01): appendJournalEntry
 * NUNCA deriva o body do PATCH de um read estável/antigo. O body do PATCH vem sempre de
 * deriveNextJournalBody(fresh, entry), onde `fresh` é o resultado de um getIssueComment
 * (GET barato) imediatamente anterior ao write, dentro de um loop verify-and-retry
 * limitado (MAX_APPEND_ATTEMPTS). O GitHub não expõe If-Match/CAS atômico em PATCH de
 * comentário — a janela TOCTOU é reduzida e bounded por retry, nunca eliminada.
 */

import { ghCli } from './sh.mjs';
import { buildMarker, hasMarker } from './markers.mjs';

// ─── Constantes ───────────────────────────────────────────────────────────────

/** Marcador canônico do diário — via markers.mjs (E1). Byte-idêntico ao literal anterior. */
export const JOURNAL_MARKER = buildMarker('journal');
export const JOURNAL_HEADER = '## 📓 Diário de implementação';

// ─── Regex de heading (4 formatos: com/sem hora × com/sem ator) ───────────────
//
// v0.2.0/v0.3.0 sem hora: ### YYYY-MM-DD · <stage>[ · <ator>]
// v0.3.0+ com hora:       ### YYYY-MM-DD HH:MM · <stage>[ · <ator>]
//
// Fronteira de segmentação e regex de parse devem aceitar os 4 formatos.

const HEADING_BOUNDARY_RE = /(?<=\n\n)(?=### \d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})? · )/;
const HEADING_FILTER_RE   = /^### \d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})? · /;
const HEADING_PARSE_RE    = /^### \d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})? · (.+?)\n([\s\S]*)$/;

// ─── Funções puras (testáveis sem rede) ──────────────────────────────────────

/**
 * Renderiza uma entrada do diário no formato canônico.
 *
 * Quando `time` está presente (HH:MM, UTC), o heading inclui hora:
 *   `### <date> <time> · <stage>[ · <ator renderizado>]`
 * Sem `time`, o formato é byte-idêntico ao v0.2.0/v0.3.0:
 *   `### <date> · <stage>[ · <ator renderizado>]`
 *
 * Quando `actor` está presente, o heading ganha um 3º segmento.
 *
 * @param {{ date: string, stage: string, text: string, time?: string, actor?: string }} entry
 *   time:  string HH:MM (UTC) — opcional; sem ele, formato legado byte-idêntico
 *   actor: string renderizado (ex: "implementor · sonnet") — já resolvido pelo chamador
 * @returns {string}
 */
export function renderJournalEntry({ date, stage, text, time, actor }) {
  const dateTime = time ? `${date} ${time}` : date;
  const heading = actor
    ? `### ${dateTime} · ${stage} · ${actor}`
    : `### ${dateTime} · ${stage}`;
  return `${heading}\n${text}\n`;
}

/**
 * Verifica se um body de comentário contém o marker do diário.
 * @param {string} body
 * @returns {boolean}
 */
export function hasJournalMarker(body) {
  return hasMarker('journal', body);
}

/**
 * Verifica se a ÚLTIMA entrada do diário já é idêntica a (stage + text).
 * Usada para idempotência: evita duplicar entradas quando o mesmo comando
 * é chamado duas vezes sem mudança de estado.
 *
 * Segmenta o body pelos HEADINGS de entrada, nunca por parágrafos (review
 * #2 c2 — split por \n\n quebrava a idempotência de texto multi-parágrafo).
 * Fronteira de entrada = heading precedido de linha em branco, que é a
 * estrutura que o append sempre produz; um heading forjado no meio de uma
 * linha de texto corrido não divide. Heading forjado que ABRE um parágrafo
 * ainda divide — pior caso é dup não detectada (entrada repetida), nunca
 * skip indevido.
 *
 * Aceita os 4 formatos de heading (com/sem hora × com/sem ator):
 *   ### YYYY-MM-DD · <stage>
 *   ### YYYY-MM-DD · <stage> · <ator>
 *   ### YYYY-MM-DD HH:MM · <stage>
 *   ### YYYY-MM-DD HH:MM · <stage> · <ator>
 *
 * @param {string} body      — body atual do comentário-diário
 * @param {string} stage     — estado a comparar
 * @param {string} text      — texto a comparar
 * @param {string} [actor]   — ator renderizado a comparar (opcional)
 * @returns {boolean}
 */
export function isLastEntryDuplicate(body, stage, text, actor) {
  if (!body) return false;

  const parts = body
    .split(HEADING_BOUNDARY_RE)
    .filter((p) => HEADING_FILTER_RE.test(p));
  if (parts.length === 0) return false;

  const last = parts[parts.length - 1];
  // Heading aceita 2 segmentos (v0.2.0/v0.3.0) OU 3 segmentos (com ator),
  // com hora opcional: ### YYYY-MM-DD[ HH:MM] · <stage>[ · <ator>]
  const m = HEADING_PARSE_RE.exec(last.trim());
  if (!m) return false;

  // m[1] pode ser "stage" ou "stage · ator renderizado"
  const headingRest = m[1].trim();
  const dotIdx = headingRest.indexOf(' · ');
  const parsedStage = dotIdx === -1 ? headingRest : headingRest.slice(0, dotIdx);
  const parsedActor = dotIdx === -1 ? undefined : headingRest.slice(dotIdx + 3);

  if (parsedStage !== stage) return false;
  // Se actor fornecido, deve coincidir; se ausente em ambos, ignora
  if (actor !== undefined && parsedActor !== actor) return false;
  return m[2].trim() === text.trim();
}

// ─── Helpers puros de paginação e validação ───────────────────────────────────

/**
 * Faz parse do output de `gh api --paginate --slurp`.
 * `--slurp` envolve as páginas num array externo: Array<Array<item>>.
 * Esta função faz JSON.parse + flat para retornar Array<item>.
 *
 * @param {string} raw — stdout de ghCli com --paginate --slurp
 * @returns {Array<object>}
 */
export function parsePaginatedSlurp(raw) {
  const pages = JSON.parse(raw); // Array<Array<item>>
  return pages.flat();
}

/**
 * Verifica se o body resultante de um append ultrapassa o limite de 65536 chars
 * do comentário do GitHub. Lança Error se ultrapassar.
 *
 * @param {string} newBody — body completo após append
 * @throws {Error} se newBody.length > 65536
 */
export function checkJournalBodyLength(newBody) {
  if (newBody.length > 65536) {
    throw new Error(
      'Diário atingiu o limite de 65536 caracteres do comentário do GitHub; rotacione ou arquive o comentário-diário.',
    );
  }
}

/**
 * Deriva o próximo body do diário a partir do body ATUAL (fresco) e da entrada.
 * Puro, sem rede/fs. Reusa isLastEntryDuplicate (dedup) e checkJournalBodyLength
 * (limite) — não duplica lógica.
 *
 * Núcleo do contrato de concorrência do TG-03/CTX-006: o chamador NUNCA deve derivar
 * o body do PATCH de um read estável — sempre deste, aplicado a um `currentBody`
 * re-buscado imediatamente antes do write (ver decisions.md D-01).
 *
 * @param {string} currentBody — body FRESCO do comentário-diário (re-fetch imediato)
 * @param {{ date: string, stage: string, text: string, time?: string, actor?: string }} entry
 * @returns {{ action: 'skip' } | { action: 'append', body: string }}
 * @throws {Error} se o body resultante ultrapassar 65536 chars (via checkJournalBodyLength)
 */
export function deriveNextJournalBody(currentBody, entry) {
  const entryText = renderJournalEntry(entry);
  if (isLastEntryDuplicate(currentBody, entry.stage, entry.text, entry.actor)) {
    return { action: 'skip' };
  }
  const body = `${currentBody.trimEnd()}\n\n${entryText}`;
  checkJournalBodyLength(body);
  return { action: 'append', body };
}

// ─── Funções com rede ─────────────────────────────────────────────────────────

/**
 * Lista comentários de uma issue paginando via ghCli.
 * Usa --paginate + --slurp para evitar JSON inválido com >30 comentários
 * (--paginate sozinho concatena arrays: `[...][...]`, inválido).
 *
 * Exportada para reuso em outros módulos de review (DRY).
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @param {{ env?: NodeJS.ProcessEnv }} [shOpts] — override de identidade (ex.: GH_TOKEN de
 *   uma persona), repassado a ghCli(). Omitido = comportamento de hoje (sessão do dono).
 * @returns {Array<{ id: number, body: string, user: { login: string } }>}
 */
export function listIssueComments(repoOwner, repoName, issueNumber, shOpts = {}) {
  // --paginate + --slurp: envolve as páginas num array externo (JSON válido)
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues/${issueNumber}/comments`,
    '-f', 'per_page=100',
    '--paginate',
    '--slurp',
    '-X', 'GET',
  ], shOpts);
  return parsePaginatedSlurp(raw);
}

/**
 * Busca UM comentário pelo id (GET barato — o primitivo de re-fetch para o contrato
 * de concorrência do TG-03/CTX-006). `listIssueComments` é paginado/caro demais para
 * re-buscar dentro de um loop de retry; este é o primitivo dedicado.
 *
 * Exportada para reuso (review, context-write herdarão o contrato).
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} commentId
 * @param {{ env?: NodeJS.ProcessEnv }} [shOpts] — override de identidade, repassado a ghCli().
 * @returns {{ id: number, body: string, user: { login: string } }}
 */
export function getIssueComment(repoOwner, repoName, commentId, shOpts = {}) {
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues/comments/${commentId}`,
    '-X', 'GET',
  ], shOpts);
  return JSON.parse(raw);
}

/**
 * Cria um novo comentário-diário na issue — delega para createIssueComment (DRY).
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @param {string} entryText — texto renderizado da entrada (renderJournalEntry)
 * @returns {{ id: number, html_url: string }}
 */
function createJournalComment(repoOwner, repoName, issueNumber, entryText) {
  const body = `${JOURNAL_HEADER}\n${JOURNAL_MARKER}\n\n${entryText}`;
  return createIssueComment(repoOwner, repoName, issueNumber, body);
}

/**
 * Cria um comentário qualquer na issue (corpo arbitrário).
 *
 * Exportada para reuso em módulos de review (DRY).
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @param {string} body — corpo completo do comentário
 * @param {{ env?: NodeJS.ProcessEnv }} [shOpts] — override de identidade (ex.: GH_TOKEN de
 *   uma persona), repassado a ghCli(). Omitido = comportamento de hoje (sessão do dono).
 * @returns {{ id: number, html_url: string }}
 */
export function createIssueComment(repoOwner, repoName, issueNumber, body, shOpts = {}) {
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues/${issueNumber}/comments`,
    '-X', 'POST',
    '-f', `body=${body}`,
  ], shOpts);
  return JSON.parse(raw);
}

/**
 * Atualiza um comentário existente (PATCH — substitui o body).
 *
 * Exportada para reuso em módulos de review (DRY).
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} commentId
 * @param {string} newBody — body completo atualizado
 * @param {{ env?: NodeJS.ProcessEnv }} [shOpts] — override de identidade (ex.: GH_TOKEN de
 *   uma persona), repassado a ghCli(). Omitido = comportamento de hoje (sessão do dono).
 * @returns {{ id: number, html_url: string }}
 */
export function patchIssueComment(repoOwner, repoName, commentId, newBody, shOpts = {}) {
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues/comments/${commentId}`,
    '-X', 'PATCH',
    '-f', `body=${newBody}`,
  ], shOpts);
  return JSON.parse(raw);
}

/** Atualiza um comentário-diário existente — delega para patchIssueComment (DRY). */
function patchJournalComment(repoOwner, repoName, commentId, newBody) {
  return patchIssueComment(repoOwner, repoName, commentId, newBody);
}

/** Máximo de tentativas do loop verify-and-retry de `appendJournalEntry` (E3). */
export const MAX_APPEND_ATTEMPTS = 3;

/**
 * Gateway real (default) — encapsula os 4 primitivos de IO usados por
 * `appendJournalEntry` atrás de uma interface uniforme e injetável. O seam
 * (parâmetro `gateway`) permite testar o contrato de concorrência sem rede
 * (ver test/journal-concurrency.test.mjs).
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @returns {{ list: () => Array<object>, get: (id: number) => object,
 *             create: (body: string) => object, patch: (id: number, body: string) => object }}
 */
function defaultGateway(repoOwner, repoName, issueNumber) {
  return {
    list: () => listIssueComments(repoOwner, repoName, issueNumber),
    get: (id) => getIssueComment(repoOwner, repoName, id),
    create: (entryText) => createJournalComment(repoOwner, repoName, issueNumber, entryText),
    patch: (id, body) => patchJournalComment(repoOwner, repoName, id, body),
  };
}

/**
 * Busca ou cria o comentário-diário de uma issue e acrescenta a entrada.
 *
 * Contrato de concorrência (TG-03/CTX-006 — ver decisions.md D-01): o mecanismo
 * DEFAULT é append-only. O body do PATCH **nunca** é derivado do snapshot lido no
 * passo 1 (`comments`/`existing.body`) — sempre de `deriveNextJournalBody(fresh, ...)`,
 * onde `fresh` vem de um `gateway.get` (GET barato) imediatamente anterior ao write.
 * Um loop verify-and-retry (até `MAX_APPEND_ATTEMPTS`) detecta clobber entre o PATCH
 * e o read-back de verificação e converge: no próximo giro, o `fresh` já inclui a
 * escrita do concorrente e o append re-mescla ambas. O GitHub não oferece CAS atômico
 * (If-Match) em PATCH de comentário — a janela TOCTOU é reduzida e bounded, não zerada.
 *
 * Comportamento observável (preservado):
 * - Busca comentário com `JOURNAL_MARKER` na issue, filtrando também pelo
 *   login do usuário autenticado (parâmetro `login`).
 * - Se a última entrada já for idêntica (stage + actor + text) → retorna `skipped`.
 * - Se encontrou → PATCH com body fresco + nova entrada (re-fetch-antes-do-write).
 * - Se não encontrou → POST com header + marker + entrada (sem janela de lost-update).
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @param {{ date: string, stage: string, text: string, time?: string, actor?: string }} entry
 *   time:  string HH:MM (UTC) opcional
 *   actor: string renderizado opcional (ex: "implementor · sonnet")
 * @param {string} login — login do usuário autenticado (injetado pela facade)
 * @param {{ list: Function, get: Function, create: Function, patch: Function }} [gateway]
 *   — seam injetável para testes sem rede; default = gateway real (ghCli).
 * @returns {{ result: 'created'|'appended'|'skipped', commentId?: number, url?: string }}
 * @throws {Error} se a concorrência não convergir após MAX_APPEND_ATTEMPTS tentativas
 */
export function appendJournalEntry(
  repoOwner,
  repoName,
  issueNumber,
  entry,
  login,
  gateway = defaultGateway(repoOwner, repoName, issueNumber),
) {
  const comments = gateway.list();
  const existing = comments.find((c) => hasJournalMarker(c.body) && c.user?.login === login);

  if (!existing) {
    // POST não tem janela de lost-update — cria o único comentário-diário.
    const created = gateway.create(renderJournalEntry(entry));
    return { result: 'created', commentId: created.id, url: created.html_url };
  }

  for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt += 1) {
    // Re-fetch IMEDIATAMENTE ANTES do write — nunca usar `existing.body` (stale).
    const fresh = gateway.get(existing.id).body;
    const next = deriveNextJournalBody(fresh, entry);

    if (next.action === 'skip') {
      return { result: 'skipped', commentId: existing.id };
    }

    const patched = gateway.patch(existing.id, next.body);

    // Read-back por CONTENÇÃO, não igualdade estrita (E3-3e): a escrita é boa se
    // (a) a nova entrada sobreviveu E (b) nada que estava em `fresh` sumiu. Um
    // append concorrente BENIGNO (que só ACRESCENTA) preserva ambos → sucesso sem
    // retry. Igualdade estrita trataria esse append como clobber e re-tentaria,
    // RE-anexando a entrada (isLastEntryDuplicate só olha a última) → DUPLICATA.
    // Retry só quando conteúdo DESAPARECEU (clobber real). O `includes` tolera só
    // whitespace à DIREITA (trimEnd), NÃO normalização interna do body pelo GitHub
    // (colapso de linhas em branco, CRLF↔LF no meio) — a rede de segurança real
    // contra isso é o dedup por trim (isLastEntryDuplicate) no re-giro, que impede
    // re-anexar a entrada mesmo se o `includes` falhar por normalização benigna.
    const after = gateway.get(existing.id).body;
    const entryText = renderJournalEntry(entry);
    if (after.includes(entryText.trimEnd()) && after.includes(fresh.trimEnd())) {
      return { result: 'appended', commentId: patched.id, url: patched.html_url };
    }
    // Clobber real (conteúdo sumiu) entre o patch e o read-back — retry. No próximo
    // giro, `fresh` já inclui a escrita do concorrente e o append re-mescla ambas.
  }

  throw new Error(
    `Diário: concorrência não convergiu após ${MAX_APPEND_ATTEMPTS} tentativas (comentário #${existing.id}).`,
  );
}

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
 *                            parsePaginatedSlurp, checkJournalBodyLength
 * Funções com rede: appendJournalEntry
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

/**
 * Busca ou cria o comentário-diário de uma issue e acrescenta a entrada.
 *
 * Comportamento:
 * - Busca comentário com `JOURNAL_MARKER` na issue, filtrando também pelo
 *   login do usuário autenticado (parâmetro `login`).
 * - Se a última entrada já for idêntica (stage + actor + text) → retorna `skipped`.
 * - Se encontrou → PATCH com body atual + nova entrada.
 * - Se não encontrou → POST com header + marker + entrada.
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @param {{ date: string, stage: string, text: string, time?: string, actor?: string }} entry
 *   time:  string HH:MM (UTC) opcional
 *   actor: string renderizado opcional (ex: "implementor · sonnet")
 * @param {string} login — login do usuário autenticado (injetado pela facade)
 * @returns {{ result: 'created'|'appended'|'skipped', commentId?: number, url?: string }}
 */
export function appendJournalEntry(repoOwner, repoName, issueNumber, entry, login) {
  const entryText = renderJournalEntry(entry);

  const comments = listIssueComments(repoOwner, repoName, issueNumber);
  const existing = comments.find((c) => hasJournalMarker(c.body) && c.user?.login === login);

  if (existing) {
    if (isLastEntryDuplicate(existing.body, entry.stage, entry.text, entry.actor)) {
      return { result: 'skipped', commentId: existing.id };
    }
    const newBody = `${existing.body.trimEnd()}\n\n${entryText}`;
    checkJournalBodyLength(newBody);
    const updated = patchJournalComment(repoOwner, repoName, existing.id, newBody);
    return { result: 'appended', commentId: updated.id, url: updated.html_url };
  }

  const created = createJournalComment(repoOwner, repoName, issueNumber, entryText);
  return { result: 'created', commentId: created.id, url: created.html_url };
}

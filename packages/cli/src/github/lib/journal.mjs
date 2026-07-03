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

// ─── Constantes ───────────────────────────────────────────────────────────────

export const JOURNAL_MARKER = '<!-- prismanage:journal -->';
export const JOURNAL_HEADER = '## 📓 Diário de implementação';

// ─── Funções puras (testáveis sem rede) ──────────────────────────────────────

/**
 * Renderiza uma entrada do diário no formato canônico.
 *
 * @param {{ date: string, stage: string, text: string }} entry
 * @returns {string}  ex: "### 2026-07-03 · implementing\ntexto da nota\n"
 */
export function renderJournalEntry({ date, stage, text }) {
  return `### ${date} · ${stage}\n${text}\n`;
}

/**
 * Verifica se um body de comentário contém o marker do diário.
 * @param {string} body
 * @returns {boolean}
 */
export function hasJournalMarker(body) {
  return typeof body === 'string' && body.includes(JOURNAL_MARKER);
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
 * @param {string} body      — body atual do comentário-diário
 * @param {string} stage     — estado a comparar
 * @param {string} text      — texto a comparar
 * @returns {boolean}
 */
export function isLastEntryDuplicate(body, stage, text) {
  if (!body) return false;

  const parts = body
    .split(/(?<=\n\n)(?=### \d{4}-\d{2}-\d{2} · )/)
    .filter((p) => /^### \d{4}-\d{2}-\d{2} · /.test(p));
  if (parts.length === 0) return false;

  const last = parts[parts.length - 1];
  const m = /^### \d{4}-\d{2}-\d{2} · (.+?)\n([\s\S]*)$/.exec(last.trim());
  if (!m) return false;
  return m[1].trim() === stage && m[2].trim() === text.trim();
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
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @returns {Array<{ id: number, body: string, user: { login: string } }>}
 */
function listIssueComments(repoOwner, repoName, issueNumber) {
  // --paginate + --slurp: envolve as páginas num array externo (JSON válido)
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues/${issueNumber}/comments`,
    '-f', 'per_page=100',
    '--paginate',
    '--slurp',
    '-X', 'GET',
  ]);
  return parsePaginatedSlurp(raw);
}

/**
 * Cria um novo comentário-diário na issue.
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @param {string} entryText — texto renderizado da entrada (renderJournalEntry)
 * @returns {{ id: number, html_url: string }}
 */
function createJournalComment(repoOwner, repoName, issueNumber, entryText) {
  const body = `${JOURNAL_HEADER}\n${JOURNAL_MARKER}\n\n${entryText}`;
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues/${issueNumber}/comments`,
    '-X', 'POST',
    '-f', `body=${body}`,
  ]);
  return JSON.parse(raw);
}

/**
 * Atualiza um comentário-diário existente (append de nova entrada).
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} commentId
 * @param {string} newBody — body completo atualizado
 * @returns {{ id: number, html_url: string }}
 */
function patchJournalComment(repoOwner, repoName, commentId, newBody) {
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues/comments/${commentId}`,
    '-X', 'PATCH',
    '-f', `body=${newBody}`,
  ]);
  return JSON.parse(raw);
}

/**
 * Busca ou cria o comentário-diário de uma issue e acrescenta a entrada.
 *
 * Comportamento:
 * - Busca comentário com `JOURNAL_MARKER` na issue, filtrando também pelo
 *   login do usuário autenticado (parâmetro `login`).
 * - Se a última entrada já for idêntica (stage + text) → retorna `skipped`.
 * - Se encontrou → PATCH com body atual + nova entrada.
 * - Se não encontrou → POST com header + marker + entrada.
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @param {{ date: string, stage: string, text: string }} entry
 * @param {string} login — login do usuário autenticado (injetado pela facade)
 * @returns {{ result: 'created'|'appended'|'skipped', commentId?: number, url?: string }}
 */
export function appendJournalEntry(repoOwner, repoName, issueNumber, entry, login) {
  const entryText = renderJournalEntry(entry);

  const comments = listIssueComments(repoOwner, repoName, issueNumber);
  const existing = comments.find((c) => hasJournalMarker(c.body) && c.user?.login === login);

  if (existing) {
    if (isLastEntryDuplicate(existing.body, entry.stage, entry.text)) {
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

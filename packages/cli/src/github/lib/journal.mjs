/**
 * github/lib/journal.mjs — Diário de implementação mantido como comentário fixo na issue
 *
 * Cada issue tem UM comentário-diário identificado pelo marker HTML
 * `<!-- prismanage:journal -->`. Entradas são acrescentadas ao final do body
 * existente (append), nunca recriadas.
 *
 * Camada 2: recebe owner/repo como parâmetros — NÃO importa config.mjs.
 * Camada 3 (github.mjs) injeta owner/repo e re-exporta as funções.
 *
 * Funções puras (sem rede): renderJournalEntry, hasJournalMarker, isLastEntryDuplicate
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
 * @param {string} body      — body atual do comentário-diário
 * @param {string} stage     — estado a comparar
 * @param {string} text      — texto a comparar
 * @returns {boolean}
 */
export function isLastEntryDuplicate(body, stage, text) {
  if (!body) return false;

  // Localiza todos os headings de entrada (### YYYY-MM-DD · <stage>)
  const headingRe = /^### \d{4}-\d{2}-\d{2} · .+$/gm;
  const matches = [...body.matchAll(headingRe)];
  if (matches.length === 0) return false;

  const lastMatch = matches[matches.length - 1];
  const lastIndex = lastMatch.index;
  const bodyAfterHeading = body.slice(lastIndex + lastMatch[0].length).trimStart();

  // Extrai o texto até o próximo heading ou fim do body
  const nextHeadingMatch = /^### /m.exec(bodyAfterHeading);
  const lastText = nextHeadingMatch
    ? bodyAfterHeading.slice(0, nextHeadingMatch.index).trim()
    : bodyAfterHeading.trim();

  // Compara stage (extraído do heading) e text
  const lastHeadingStage = lastMatch[0].replace(/^### \d{4}-\d{2}-\d{2} · /, '').trim();
  return lastHeadingStage === stage && lastText === text.trim();
}

// ─── Funções com rede ─────────────────────────────────────────────────────────

/**
 * Lista comentários de uma issue paginando via ghCli.
 * Retorna array de { id, body } de comentários do usuário autenticado.
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @returns {Array<{ id: number, body: string, user: { login: string } }>}
 */
function listIssueComments(repoOwner, repoName, issueNumber) {
  // --paginate concatena páginas como array JSON válido
  const raw = ghCli([
    'api',
    `repos/${repoOwner}/${repoName}/issues/${issueNumber}/comments`,
    '--paginate',
    '-X', 'GET',
  ]);
  return JSON.parse(raw);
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
 * - Busca comentário com `JOURNAL_MARKER` na issue.
 * - Se a última entrada já for idêntica (stage + text) → retorna `skipped`.
 * - Se encontrou → PATCH com body atual + nova entrada.
 * - Se não encontrou → POST com header + marker + entrada.
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number} issueNumber
 * @param {{ date: string, stage: string, text: string }} entry
 * @returns {{ result: 'created'|'appended'|'skipped', commentId?: number, url?: string }}
 */
export function appendJournalEntry(repoOwner, repoName, issueNumber, entry) {
  const entryText = renderJournalEntry(entry);

  const comments = listIssueComments(repoOwner, repoName, issueNumber);
  const existing = comments.find((c) => hasJournalMarker(c.body));

  if (existing) {
    if (isLastEntryDuplicate(existing.body, entry.stage, entry.text)) {
      return { result: 'skipped', commentId: existing.id };
    }
    const newBody = `${existing.body.trimEnd()}\n\n${entryText}`;
    const updated = patchJournalComment(repoOwner, repoName, existing.id, newBody);
    return { result: 'appended', commentId: updated.id, url: updated.html_url };
  }

  const created = createJournalComment(repoOwner, repoName, issueNumber, entryText);
  return { result: 'created', commentId: created.id, url: created.html_url };
}

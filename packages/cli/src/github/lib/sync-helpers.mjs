/**
 * github/lib/sync-helpers.mjs — Helpers puros compartilhados (camada 2)
 *
 * Funções sem side-effects, testáveis em isolamento.
 * Usados por: sync/pr.mjs, sync/done.mjs, check/list.mjs, check/board.mjs
 */

/**
 * Extrai o número do PR de uma URL do GitHub.
 *
 * Padrão esperado: https://github.com/<owner>/<repo>/pull/<N>[?|#|/|fim]
 *
 * @param {string} url
 * @returns {string} — número como string
 * @throws {Error} se a URL não contiver um número de PR válido
 */
export function parsePrNumber(url) {
  const m = String(url ?? '').match(/\/pull\/(\d+)(?:[/?#]|$)/);
  if (!m) {
    throw new Error(
      `URL de PR inválida ou sem número: "${url}". ` +
        'Esperado: https://github.com/<owner>/<repo>/pull/<N>',
    );
  }
  return m[1];
}

/**
 * Normaliza um string de status para comparação case-insensitive e
 * independente de separadores (espaço, underscore, hífen).
 *
 * Exemplos:
 *   "In Progress" → "inprogress"
 *   "in_progress" → "inprogress"
 *   "IN-PROGRESS" → "inprogress"
 *
 * @param {string} s
 * @returns {string}
 */
export function normalizeStatus(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

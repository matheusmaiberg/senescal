/**
 * github/lib/text.mjs — Utilitários de texto (funções puras, zero deps internas)
 */

// ─── slugify ─────────────────────────────────────────────────────────────────

/**
 * Converte texto em slug de branch (lowercase, hífens, max 50 chars).
 * @param {string} text
 * @returns {string}
 */
export function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .substring(0, 50)
    .replace(/-+$/, '');
}

// ─── inferType ───────────────────────────────────────────────────────────────

/**
 * Infere o option ID de Type a partir do prefixo do título (feat:, fix:, etc).
 * @param {string} title
 * @param {Record<string, string>} typeOptions - mapa prefixo → option ID
 * @returns {string|null}
 */
export function inferType(title, typeOptions) {
  const prefix = title.split(':')[0]?.toLowerCase().trim();
  return typeOptions[prefix] ?? null;
}

// ─── inferBranchPrefix ───────────────────────────────────────────────────────

/**
 * Infere o prefixo de branch a partir do prefixo do título (feat:, fix:, etc).
 * Segue as convenções do projeto: feat, fix, refactor, docs, chore, perf, style, test.
 * @param {string} title
 * @returns {string}
 */
export function inferBranchPrefix(title) {
  const VALID_PREFIXES = new Set(['feat', 'fix', 'refactor', 'docs', 'chore', 'perf', 'style', 'test']);
  const beforeColon = title.split(':')[0]?.toLowerCase().trim() ?? '';
  const prefix = beforeColon.split('(')[0].trim();
  return VALID_PREFIXES.has(prefix) ? prefix : 'feat';
}

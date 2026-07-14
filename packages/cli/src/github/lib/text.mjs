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

// ─── Formatação de referências e idades (issue #31) ─────────────────────────

/**
 * Trunca um título para caber em linha de resumo (~40 chars).
 * null/undefined → ''. O sufixo '…' conta dentro do limite.
 * @param {string|null|undefined} title
 * @param {number} [max=40]
 * @returns {string}
 */
export function truncTitle(title, max = 40) {
  const t = String(title ?? '').trim();
  if (t.length <= max) return t;
  return t.slice(0, max - 1).trimEnd() + '…';
}

/**
 * Referência exibível de issue/PR: `#31 "título truncado"`.
 * Sem título → só `#31` (nunca aspas vazias).
 * @param {number} number
 * @param {string|null|undefined} title
 * @param {number} [max=40]
 * @returns {string}
 */
export function issueRef(number, title, max = 40) {
  const t = truncTitle(title, max);
  return t ? `#${number} "${t}"` : `#${number}`;
}

/**
 * Idade legível de um timestamp (ISO string ou ms):
 * "5min atrás" · "3h atrás" · "2d atrás". Inválido → null (caller omite).
 * @param {string|number} ts
 * @param {number} [nowMs=Date.now()]
 * @returns {string|null}
 */
export function ageLabel(ts, nowMs = Date.now()) {
  const t = typeof ts === 'number' ? ts : new Date(ts).getTime();
  if (!Number.isFinite(t)) return null;
  const mins = Math.max(0, Math.round((nowMs - t) / 60000));
  if (mins < 60) return `${mins}min atrás`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h atrás`;
  return `${Math.round(h / 24)}d atrás`;
}

// ─── firstSentence (issue #32) ───────────────────────────────────────────────

/**
 * Primeira frase de um texto markdown, achatada em 1 linha e truncada.
 * Remove marcador de blockquote no início de linha, links [txt](url) → txt,
 * ênfase/código inline (asteriscos e backticks) e colapsa whitespace; corta
 * na primeira quebra de frase (. ! ? seguida de espaço/fim) e trunca via
 * truncTitle(max). Vazio/null → ''.
 * @param {string|null|undefined} text
 * @param {number} [max=120]
 * @returns {string}
 */
export function firstSentence(text, max = 120) {
  const flat = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*>\s?/, ''))
    .join(' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!flat) return '';
  const m = flat.match(/^.*?[.!?](?=\s|$)/);
  return truncTitle(m ? m[0] : flat, max);
}

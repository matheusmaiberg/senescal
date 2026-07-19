/**
 * lib/issue-ref.mjs — Parsing canônico de referência numérica de issue.
 *
 * FONTE ÚNICA (DRY duro — review c1 da #175, finding E2a): antes desta lib a
 * mesma normalização `175 | '175' | '#175' → 175` nascia 3× (agent/lib/
 * checkpoint.mjs, agent/sync/checkpoint.mjs e github/lib/issue-switch.mjs),
 * cada uma com contrato de erro ligeiramente diferente. Aqui ficam as três
 * variantes explícitas:
 *
 *   - `parseIssueNumber`   → number|null  (soft: para fluxo de CLI que devolve
 *                            `{ ok:false }` com fix_hint em vez de lançar)
 *   - `requireIssueNumber` → number       (fail-loud: para adapters de lib onde
 *                            input inválido é bug do caller)
 *   - `canonicalIssueRef`  → `#<n>`       (forma canônica usada como valor de
 *                            `active_issue` no AgentStateStore — nunca `##175`)
 *
 * Funções puras — sem I/O, sem ctx.
 */

/**
 * Normaliza uma referência de issue para número inteiro positivo.
 * Aceita `175`, `'175'` e `'#175'` (com espaços nas bordas).
 * @param {string|number|null|undefined} raw
 * @returns {number|null} `null` quando não é um inteiro positivo
 */
export function parseIssueNumber(raw) {
  const n = Number(String(raw ?? '').trim().replace(/^#/, ''));
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Variante fail-loud de `parseIssueNumber`: lança em input inválido.
 * @param {string|number|null|undefined} raw
 * @param {string} [context] prefixo da mensagem de erro (ex.: 'checkpoint')
 * @returns {number}
 */
export function requireIssueNumber(raw, context = 'issue') {
  const n = parseIssueNumber(raw);
  if (n === null) {
    throw new Error(`${context}: número de issue inválido: "${raw}". Use um inteiro positivo (ex.: 175).`);
  }
  return n;
}

/**
 * Forma canônica `#<n>` de uma referência de issue (fail-loud).
 * Nunca dobra o `#` (`'#175'` → `'#175'`, não `'##175'`).
 * @param {string|number|null|undefined} raw
 * @param {string} [context] prefixo da mensagem de erro
 * @returns {string}
 */
export function canonicalIssueRef(raw, context = 'issue') {
  return `#${requireIssueNumber(raw, context)}`;
}

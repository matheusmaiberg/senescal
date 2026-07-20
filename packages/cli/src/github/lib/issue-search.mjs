/**
 * github/lib/issue-search.mjs — Busca de issues + dedup (funções puras de transporte)
 *
 * Estilo funcional (zero classe), camada 2. Consumido diretamente por
 * check/issues.mjs (read-command) e make/issue.mjs (guard de dedup) — extraído
 * para NÃO duplicar `ghCli(['issue','list','--search',...])` nos dois callers.
 * Read-only: nenhuma função aqui muda estado remoto.
 */

import { ghCli } from './sh.mjs';

const DEFAULT_LIMIT = 100;

/** Estados aceitos por `gh issue list --state`. */
export const VALID_STATES = new Set(['open', 'closed', 'all']);

/**
 * Normaliza título para comparação de duplicata: trim + colapsa espaços + lowercase.
 * Comparação é sobre o título FINAL (com title_prefix já aplicado), nunca o raw.
 * @param {string} title
 * @returns {string}
 */
export function normalizeTitle(title) {
  return String(title ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Busca issues via `gh issue list --search`. Só transporte + parse — sem heurística.
 * @param {{ term: string, state?: 'open'|'closed'|'all', milestone?: string|number|null, limit?: number }} opts
 * @returns {Array<{ number: number, title: string, state: string, url: string, labels: Array<{name:string}> }>}
 * @throws {Error} se a resposta do gh não for JSON parseável
 */
export function searchIssues({ term, state = 'open', milestone = null, limit = DEFAULT_LIMIT } = {}) {
  const args = [
    'issue', 'list',
    '--search', String(term ?? ''),
    '--state', state,
    '--json', 'number,title,state,url,labels',
    '--limit', String(limit),
  ];
  // `--milestone` aceita número OU título (verificado no --help): passa o valor cru.
  if (milestone != null && milestone !== '' && milestone !== true) {
    args.push('--milestone', String(milestone));
  }
  const raw = ghCli(args);
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`Resposta inesperada de gh issue list: ${raw.slice(0, 120)}`);
  }
}

/**
 * Issues cujo título normalizado é EXATAMENTE igual ao dado (match exato, não
 * fuzzy — evita falso-positivo). Guard de dedup de make issue.
 * @param {string} title — título final (prefixo já aplicado)
 * @param {{ state?: 'open'|'closed'|'all', _search?: typeof searchIssues }} [opts]
 *   _search: seam de teste (default = searchIssues real; produção não passa).
 * @returns {Array<{ number: number, title: string, url: string }>}
 */
export function findDuplicateIssues(title, { state = 'open', _search = searchIssues } = {}) {
  const target = normalizeTitle(title);
  if (!target) return [];
  const candidates = _search({ term: title, state });
  return candidates.filter((i) => normalizeTitle(i.title) === target);
}

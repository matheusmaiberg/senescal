/**
 * agent/lib/paths.mjs — Normalização de paths para comparação entre worktrees.
 *
 * FONTE ÚNICA (DRY duro — review c1 da #175, finding E2b): esta regra vivia
 * copiada em resolver.mjs e re-nascia (com variante INCONSISTENTE, sem
 * case-fold) em github/lib/issue-switch.mjs e agent/sync/checkpoint.mjs.
 *
 * Racional: `git worktree list` devolve paths com `/` (mesmo no Windows),
 * enquanto `path.join()`/cwd no chamador produz `\` — `path.resolve()`
 * equaliza o separador; no Windows compara também case-insensitive (drive
 * letter `C:` vs `c:` diverge entre fontes — mesma convenção de
 * worktree.mjs listSessions).
 *
 * Função pura — sem I/O, sem ctx.
 */

import path from 'node:path';

const CASE_INSENSITIVE_PATHS = process.platform === 'win32';

/**
 * Normaliza um path para servir de chave de comparação/lookup entre fontes
 * (git worktree list × agents-state.json × cwd).
 * @param {string|null|undefined} p
 * @returns {string|null} path resolvido (lowercased no win32), ou `null` se vazio
 */
export function normPath(p) {
  if (!p) return null;
  const resolved = path.resolve(p);
  return CASE_INSENSITIVE_PATHS ? resolved.toLowerCase() : resolved;
}

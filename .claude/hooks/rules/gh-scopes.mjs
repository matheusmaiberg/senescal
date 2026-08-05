/**
 * rules/gh-scopes.mjs — Avisa scopes faltando no gh auth.
 *
 * Roda no SessionStart. Verifica se o gh tem os scopes required (default: ['project']).
 * Se falta algum, injeta mensagem no contexto com o comando para refresh.
 */

import { spawnSync } from 'node:child_process';
import { hint } from '../actions/hint.mjs';

export const meta = {
  name: 'gh-scopes',
  events: ['SessionStart'],
  priority: 10,
  outputMode: 'combine',
};

/**
 * Verifica scopes do gh auth.
 * @param {string[]} required — scopes obrigatórios
 * @returns {string[]} — scopes faltando
 */
function checkGhScopes(required) {
  try {
    const r = spawnSync('gh', ['auth', 'status'], { encoding: 'utf8', timeout: 8000 });
    const out = r.stdout + r.stderr;
    const m = out.match(/Token scopes:\s*(.+)/i);
    if (!m) return [];
    const current = m[1].split(',').map((s) => s.trim().replace(/['"]/g, ''));
    return required.filter((s) => !current.includes(s));
  } catch {
    return []; // fail-open
  }
}

export function matches() {
  // Sempre roda no SessionStart (é uma verificação, não filtro de comando)
  return true;
}

export function execute(input, { rule }) {
  const required = rule?.required || ['project'];
  const missing = checkGhScopes(required);
  if (missing.length === 0) return null;

  return hint(
    `⚠️ [gh] Scopes faltando: ${missing.join(', ')}\n→ gh auth refresh -s ${missing.join(',')}`,
    'SessionStart'
  );
}

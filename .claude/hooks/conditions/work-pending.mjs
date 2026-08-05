/**
 * conditions/work-pending.mjs — Há trabalho pendente imediato?
 *
 * Usa para decidir se vale sugerir /clear (fronteira de contexto) ou se o
 * agente deve continuar trabalhando.
 *
 * Fail-open: qualquer erro de spawn / parse → assume sem trabalho pendente
 * (melhor sugerir /clear desnecessariamente que travar).
 */

import { spawnSync } from 'node:child_process';

/**
 * Há PRs abertos no GitHub?
 * @returns {boolean}
 */
function hasOpenPRs() {
  try {
    const r = spawnSync('gh pr list --state open --json number --jq length', {
      shell: true, encoding: 'utf8', timeout: 5000,
    });
    return parseInt(r.stdout?.trim() || '0', 10) > 0;
  } catch {
    return false;
  }
}

/**
 * Há branches locais com commits ahead do origin/master?
 * Exclui master e worktrees (não contam como trabalho pendente).
 * @returns {boolean}
 */
function hasBranchesAhead() {
  try {
    const r = spawnSync(
      'git for-each-ref --format="%(refname:short)" refs/heads/ | grep -v -E "^(master|worktree-)" | head -20',
      { shell: true, encoding: 'utf8', timeout: 5000 }
    );
    const branches = r.stdout?.trim().split('\n').filter(Boolean) || [];
    for (const branch of branches) {
      const ahead = spawnSync(`git rev-list --count origin/master..${branch}`, {
        shell: true, encoding: 'utf8', timeout: 3000,
      });
      if (parseInt(ahead.stdout?.trim() || '0', 10) > 0) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Há trabalho pendente imediato? (PRs abertos OU branches com commits ahead)
 * @returns {boolean}
 */
export function hasPendingWork() {
  return hasOpenPRs() || hasBranchesAhead();
}

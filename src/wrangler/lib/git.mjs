/**
 * wrangler/lib/git.mjs — Helpers git específicos para comandos wrangler.
 */

import { memoizeSync } from '#lib/cache';
import { git } from '../../lib/git.mjs';

/**
 * Retorna o nome da branch atual, ou 'detached' em HEAD detached.
 * Cacheado por cwd para reduzir chamadas repetidas na mesma invocação.
 * @param {string} cwd
 * @returns {string}
 */
export const currentBranch = memoizeSync(function currentBranch(cwd) {
  const branchRes = git(['branch', '--show-current'], { cwd, allowFail: true });
  if (branchRes.ok && branchRes.stdout) return branchRes.stdout;

  const refRes = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, allowFail: true });
  if (refRes.ok) {
    return refRes.stdout === 'HEAD' ? 'detached' : refRes.stdout;
  }
  return 'detached';
}, { ttlMs: 5000 });

/**
 * wrangler/lib/git.mjs — Helpers git específicos para comandos wrangler.
 */

import { execSync } from 'node:child_process';

/**
 * Retorna o nome da branch atual, ou 'detached' em HEAD detached.
 * @param {string} cwd
 * @returns {string}
 */
export function currentBranch(cwd) {
  try {
    const branch = execSync('git branch --show-current', { encoding: 'utf-8', cwd, stdio: 'pipe' }).trim();
    if (branch) return branch;
  } catch {
    // fall through
  }

  try {
    const ref = execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf-8', cwd, stdio: 'pipe' }).trim();
    return ref === 'HEAD' ? 'detached' : ref;
  } catch {
    return 'detached';
  }
}

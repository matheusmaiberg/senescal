/**
 * conditions/git-state.mjs — Estado do git (árvore, branch, worktree).
 *
 * Predicados de baixo nível sobre o estado git local. Todos fail-open: erro
 * de spawn / fora de repo → retorna null ou false (caller decide).
 *
 * Reúne o que antes estava duplicado em vários hooks (mainWorktreePath,
 * branch detection). Fonte de verdade = git, sem rede.
 */

import path from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * Raiz da worktree PRINCIPAL via `git worktree list --porcelain` (1ª entrada).
 * Fail-open: fora de repo / erro → null.
 * @returns {string|null}
 */
export function mainWorktreePath() {
  try {
    const r = spawnSync('git worktree list --porcelain', { shell: true, encoding: 'utf8', timeout: 5000 });
    if (r.status !== 0 || !r.stdout) return null;
    const m = r.stdout.match(/^worktree\s+(.+)$/m);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

/**
 * Branch atual (HEAD) via `git rev-parse --abbrev-ref HEAD`.
 * @returns {string} — branch name, 'HEAD' se detached, '' se erro
 */
export function currentBranch() {
  try {
    const r = spawnSync('git rev-parse --abbrev-ref HEAD', { shell: true, encoding: 'utf8', timeout: 3000 });
    return r.status === 0 ? r.stdout.trim() : '';
  } catch {
    return '';
  }
}

/**
 * É a sessão o working dir principal (não worktree)? Compara cwd com
 * mainWorktreePath.
 * @param {string} [cwd] — default process.cwd()
 * @returns {boolean}
 */
export function isMainDir(cwd = process.cwd()) {
  const main = mainWorktreePath();
  if (!main) return false;
  try {
    return path.resolve(cwd) === path.resolve(main);
  } catch {
    return false;
  }
}

/**
 * A árvore atual tem mudanças não-commitadas? (`git status --porcelain`)
 * @param {string} [cwd]
 * @returns {boolean}
 */
export function isTreeDirty(cwd) {
  try {
    const args = ['status', '--porcelain'];
    const opts = { encoding: 'utf8', timeout: 3000 };
    if (cwd) { opts.cwd = cwd; }
    const r = spawnSync('git', args, opts);
    if (r.status !== 0) return false;
    return r.stdout.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Quantos commits a branch atual está AHEAD do origin/master?
 * @returns {number}
 */
export function commitsAheadOfMaster() {
  try {
    const r = spawnSync('git rev-list --count origin/master..HEAD', {
      shell: true, encoding: 'utf8', timeout: 3000,
    });
    return r.status === 0 ? parseInt(r.stdout.trim() || '0', 10) : 0;
  } catch {
    return 0;
  }
}

/**
 * Lista todas as worktrees via `git worktree list --porcelain`.
 * Primeira entrada = worktree PRINCIPAL. Fail-open: erro/fora de repo → [].
 * @returns {Array<{ path: string, branch: string|null, isMain: boolean }>}
 *   branch = nome curto sem 'refs/heads/' (ex.: 'master'); null se detached.
 */
export function listWorktrees() {
  try {
    const r = spawnSync('git worktree list --porcelain', { shell: true, encoding: 'utf8', timeout: 5000 });
    if (r.status !== 0 || !r.stdout) return [];
    const entries = [];
    let cur = null;
    for (const line of r.stdout.split('\n')) {
      if (line.startsWith('worktree ')) {
        cur = { path: line.slice('worktree '.length).trim(), branch: null, isMain: false };
        entries.push(cur);
      } else if (line.startsWith('branch ') && cur) {
        cur.branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
      }
    }
    if (entries.length > 0) entries[0].isMain = true;
    return entries;
  } catch {
    return [];
  }
}

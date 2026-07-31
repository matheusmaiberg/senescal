/**
 * agent/sync/ide-health.mjs — L4 Health Check da worktree IDE.
 *
 * Arquitetura (desacoplamento pragmático):
 *   1. **checkHealth(deps, ctx)** — lógica pura sobre dados coletados via ports.
 *      Retorna `{ ok, issues: [{ code, message, fixable }] }`.
 *   2. **autoHeal(deps, ctx, issues)** — corrige issues fixáveis em ordem.
 *      Recusa heal se árvore suja (protege trabalho do usuário).
 *
 * Checks:
 *   - marker-exists    — marker legível e válido         (fixable: re-cria)
 *   - worktree-exists  — `git worktree list` mostra path (fixable: re-cria)
 *   - git-dir-valid    — `.git` da worktree íntegro      (fixable: re-cria)
 *   - branch-correct   — checked-out na branch correta   (fixable: checkout)
 *   - up-to-date       — não está atrás de origin/master (fixable: ff-only)
 *   - tree-clean       — sem mudanças não-commitadas     (NOT fixable — recusa)
 *
 * Ports injetáveis (GitPort + FsPort de ide-ports.mjs) — testável sem disco/rede.
 *
 * severity: 'error'  ·  when: ['manual']
 */

import path from 'node:path';
import { agentConfig, worktreesRoot, mainWorktreePath } from '../lib/worktree.mjs';

// ─── Paths (mesma fórmula de ide.mjs, sem importar p/ evitar circular) ───

const IDE_WT_NAME = 'ide';

function markerPathOf(ctx) {
  return path.join(mainWorktreePath(ctx), '.prismanage', 'ide-worktree.json');
}

function worktreePathOf(ctx) {
  return path.join(worktreesRoot(ctx), IDE_WT_NAME);
}

// ─── Types ────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} HealthIssue
 * @property {string} code     — Identificador do check (ex.: 'marker-exists').
 * @property {string} message  — Descrição legível do problema.
 * @property {boolean} fixable — Se autoHeal pode resolver automaticamente.
 */

/**
 * @typedef {Object} HealthReport
 * @property {boolean} ok          — true se nenhum issue encontrado.
 * @property {HealthIssue[]} issues — Lista de problemas detectados.
 */

/**
 * @typedef {Object} HealthDeps
 * @property {import('./ide-ports.mjs').GitPort} gitPort
 * @property {import('./ide-ports.mjs').FsPort} fsPort
 */

// ─── Helpers puros ────────────────────────────────────────────────────────

/**
 * Lê o marker IDE via FsPort. Retorna null se ausente/corrompido.
 * @param {import('./ide-ports.mjs').FsPort} fsPort
 * @param {string} file
 * @returns {object|null}
 */
function readMarker(fsPort, file) {
  try {
    if (!fsPort.exists(file)) return null;
    const parsed = JSON.parse(fsPort.readFile(file));
    if (
      parsed && typeof parsed === 'object'
      && typeof parsed.path === 'string'
      && typeof parsed.branch === 'string'
    ) {
      return parsed;
    }
  } catch { /* marker ausente ou corrompido */ }
  return null;
}

/**
 * Escreve o marker IDE via FsPort (mkdir + writeFile; não-atômico mas OK p/ runtime).
 * @param {import('./ide-ports.mjs').FsPort} fsPort
 * @param {string} file
 * @param {object} data
 */
function writeMarker(fsPort, file, data) {
  fsPort.mkdir(path.dirname(file));
  fsPort.writeFile(file, JSON.stringify(data, null, 2) + '\n');
}

/**
 * Verifica se a worktree IDE aparece em `git worktree list --porcelain`.
 * @param {import('./ide-ports.mjs').GitPort} gitPort
 * @param {string} cwd — repo root
 * @param {string} targetPath — path esperado (resolved)
 * @returns {string|null} path resolvido se encontrada
 */
function findWorktree(gitPort, cwd, targetPath) {
  const target = path.resolve(targetPath);
  const out = gitPort.exec(['worktree', 'list', '--porcelain'], { cwd }).stdout;
  for (const block of out.split(/\n\n+/)) {
    for (const line of block.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (path.resolve(line.slice(9)) === target) return target;
      }
    }
  }
  return null;
}

/**
 * Branch currently checked-out num diretório git.
 * @param {import('./ide-ports.mjs').GitPort} gitPort
 * @param {string} wtPath
 * @returns {{ branch: string|null, detached: boolean }}
 */
function currentBranch(gitPort, wtPath) {
  const res = gitPort.exec(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: wtPath });
  if (!res.ok || !res.stdout) return { branch: null, detached: true };
  if (res.stdout === 'HEAD') return { branch: null, detached: true };
  return { branch: res.stdout, detached: false };
}

/**
 * Verifica se o `.git` da worktree é válido (git rev-parse --git-dir).
 * @param {import('./ide-ports.mjs').GitPort} gitPort
 * @param {string} wtPath
 * @returns {boolean}
 */
function isGitDirValid(gitPort, wtPath) {
  return gitPort.exec(['rev-parse', '--git-dir'], { cwd: wtPath }).ok;
}

/**
 * Verifica se a árvore está limpa (git status --porcelain vazio).
 * @param {import('./ide-ports.mjs').GitPort} gitPort
 * @param {string} wtPath
 * @returns {boolean}
 */
function isTreeClean(gitPort, wtPath) {
  const res = gitPort.exec(['status', '--porcelain'], { cwd: wtPath });
  return res.ok && res.stdout.trim() === '';
}

/**
 * Conta commits atrás de origin/<branch>. Tenta fetch primeiro (best-effort).
 * @param {import('./ide-ports.mjs').GitPort} gitPort
 * @param {string} wtPath
 * @param {string} branch
 * @returns {{ behind: number, fetched: boolean }}
 */
function countBehind(gitPort, wtPath, branch) {
  const fetchRes = gitPort.exec(['fetch', 'origin', branch], { cwd: wtPath });
  const res = gitPort.exec(
    ['rev-list', '--left-right', '--count', `HEAD...origin/${branch}`],
    { cwd: wtPath },
  );
  if (!res.ok) return { behind: 0, fetched: false };
  const parts = res.stdout.split(/\s+/).map((n) => Number(n) || 0);
  return { behind: parts[1] || 0, fetched: fetchRes.ok };
}

// ─── checkHealth ──────────────────────────────────────────────────────────

/**
 * Health check da worktree IDE. Pura — zero I/O além do que os ports permitem.
 *
 * @param {HealthDeps} deps
 * @param {object} ctx — contexto do plugin (paths.root, config, etc)
 * @returns {HealthReport}
 */
export function checkHealth(deps, ctx) {
  const { gitPort, fsPort } = deps;
  const intb = agentConfig(ctx).integrationBranch;
  const mPath = markerPathOf(ctx);
  const wtPath = worktreePathOf(ctx);

  /** @type {HealthIssue[]} */
  const issues = [];

  // 1. marker-exists
  const marker = readMarker(fsPort, mPath);
  if (!marker) {
    issues.push({
      code: 'marker-exists',
      message: 'Marker IDE ausente ou corrompido',
      fixable: true,
    });
  }

  // 2. worktree-exists (via git worktree list — fonte da verdade)
  const wtFound = findWorktree(gitPort, ctx.paths.root, wtPath);

  if (!wtFound) {
    issues.push({
      code: 'worktree-exists',
      message: 'Worktree IDE não registrada em git worktree list',
      fixable: true,
    });
    // Sem worktree, os demais checks (branch, up-to-date, tree-clean) não se aplicam.
    return { ok: issues.length === 0, issues };
  }

  // 3. git-dir-valid (.git da worktree íntegro)
  const gitDirOk = isGitDirValid(gitPort, wtPath);
  if (!gitDirOk) {
    issues.push({
      code: 'git-dir-valid',
      message: '.git da worktree IDE corrompido ou inacessível',
      fixable: true,
    });
    // Com .git corrompido, os demais checks não são confiáveis.
    return { ok: false, issues };
  }

  // 4. branch-correct
  const { branch } = currentBranch(gitPort, wtPath);
  if (branch !== intb) {
    issues.push({
      code: 'branch-correct',
      message: `Worktree IDE em "${branch ?? 'detached'}" (esperado: ${intb})`,
      fixable: true,
    });
  }

  // 5. up-to-date
  const { behind } = countBehind(gitPort, wtPath, intb);
  if (behind > 0) {
    issues.push({
      code: 'up-to-date',
      message: `Worktree IDE está ${behind} commit(s) atrás de origin/${intb}`,
      fixable: true,
    });
  }

  // 6. tree-clean (NOT fixable — protege trabalho)
  const clean = isTreeClean(gitPort, wtPath);
  if (!clean) {
    issues.push({
      code: 'tree-clean',
      message: 'Worktree IDE tem mudanças não-commitadas',
      fixable: false,
    });
  }

  return { ok: issues.length === 0, issues };
}

// ─── autoHeal ─────────────────────────────────────────────────────────────

/**
 * Auto-heal: corrige issues fixáveis em ordem.
 *
 * Ordem de execução:
 *   1. worktree-exists / git-dir-valid (re-cria worktree — resolve vários de uma vez)
 *   2. branch-correct (checkout da branch correta)
 *   3. up-to-date (fast-forward)
 *   4. marker-exists (re-cria marker)
 *
 * Recusa heal completo se árvore suja (tree-clean NOT fixable).
 *
 * @param {HealthDeps} deps
 * @param {object} ctx
 * @param {HealthIssue[]} issues
 * @returns {{ ok: boolean, healed: string[], refused: string[], message: string }}
 */
export function autoHeal(deps, ctx, issues) {
  const { gitPort, fsPort } = deps;
  const intb = agentConfig(ctx).integrationBranch;
  const mPath = markerPathOf(ctx);
  const wtPath = worktreePathOf(ctx);

  // Se árvore suja, recusa TUDO (protege trabalho do usuário).
  const dirtyIssue = issues.find((i) => i.code === 'tree-clean');
  if (dirtyIssue) {
    return {
      ok: false,
      healed: [],
      refused: issues.filter((i) => i.fixable).map((i) => i.code),
      message: `Recusado: ${dirtyIssue.message}. Commite/descarte antes de auto-heal.`,
    };
  }

  /** @type {string[]} */
  const healed = [];
  /** @type {string[]} */
  const refused = [];

  // Ordem de execução definida — alguns heals tornam outros desnecessários.
  const orderedCodes = ['worktree-exists', 'git-dir-valid', 'branch-correct', 'up-to-date', 'marker-exists'];

  for (const code of orderedCodes) {
    const issue = issues.find((i) => i.code === code);
    if (!issue) continue;
    if (!issue.fixable) { refused.push(code); continue; }

    switch (code) {
      case 'worktree-exists':
      case 'git-dir-valid': {
        // Re-cria worktree (remove --force + prune + add). Se um dos dois já foi healed
        // (ex.: worktree-exists re-criou e git-dir-valid ficou OK), skip.
        if (healed.includes('worktree-exists') && code === 'git-dir-valid') {
          healed.push(code); // re-criar já resolveu .git também
          continue;
        }
        // Remove antigo (best-effort; pode falhar se não existe ou .git corrompido).
        const rmResult = gitPort.exec(['worktree', 'remove', '--force', wtPath], { cwd: ctx.paths.root });
        if (!rmResult.ok) {
          // git worktree remove falhou (ex.: .git corrompido). Limpa manualmente:
          // remove o diretório via FsPort + prune para limpar a entrada no git.
          fsPort.rm(wtPath);
        }
        // Prune limpa entradas órfãs/stale do worktree list.
        gitPort.exec(['worktree', 'prune'], { cwd: ctx.paths.root });
        // Garante branch local
        const hasBranch = gitPort.exec(
          ['show-ref', '--verify', '--quiet', `refs/heads/${intb}`],
          { cwd: ctx.paths.root },
        ).ok;
        if (!hasBranch) {
          gitPort.exec(['fetch', 'origin', `${intb}:${intb}`], { cwd: ctx.paths.root });
        }
        const addRes = gitPort.exec(['worktree', 'add', wtPath, intb], { cwd: ctx.paths.root });
        if (addRes.ok) {
          healed.push(code);
          // Re-cria marker também
          writeMarker(fsPort, mPath, { path: wtPath, branch: intb });
        } else {
          refused.push(code);
        }
        break;
      }

      case 'branch-correct': {
        const coRes = gitPort.exec(['checkout', intb], { cwd: wtPath });
        if (coRes.ok) {
          healed.push(code);
          writeMarker(fsPort, mPath, { path: wtPath, branch: intb });
        } else {
          refused.push(code);
        }
        break;
      }

      case 'up-to-date': {
        const mergeRes = gitPort.exec(['merge', '--ff-only', `origin/${intb}`], { cwd: wtPath });
        if (mergeRes.ok) {
          healed.push(code);
        } else {
          refused.push(code);
        }
        break;
      }

      case 'marker-exists': {
        writeMarker(fsPort, mPath, { path: wtPath, branch: intb });
        healed.push(code);
        break;
      }

      default:
        refused.push(code);
    }
  }

  const allOk = refused.length === 0;
  return {
    ok: allOk,
    healed,
    refused,
    message: allOk
      ? `Auto-heal completo: ${healed.join(', ')}`
      : `Auto-heal parcial: healed=[${healed.join(',') || 'nenhum'}] refused=[${refused.join(',')}]`,
  };
}

#!/usr/bin/env node
/**
 * post-merge-ide.mjs — Hook `post-merge`: re-attacha a worktree IDE na branch
 * de integração (master) após o merge, no novo topo.
 *
 * PARCEIRO de pre-merge-ide.mjs (#308): o pre-merge detachou a IDE (liberou o
 * ref master p/ o `git branch -f` do pós-merge funcionar). Agora o merge já
 * aconteceu e origin/master avançou — este hook faz `git checkout master` na
 * worktree IDE para reposicioná-la no novo topo, e atualiza o marker com o
 * branch corrente (idempotente: se o marker já aponta p/ master, só loga).
 *
 * Fail-open (exit 0 sempre): mesma política do pre-merge. Se o marker não
 * existe, a worktree não existe, o git falha — tudo vira log em stderr + exit 0.
 * O usuário pode re-attachar manualmente com `prismanage agent sync ide`.
 *
 * Standalone (zero deps). Exporta `run(cwd)` p/ reuso testável.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MARKER_REL = path.join('.prismanage', 'ide-worktree.json');

// ─── Pure helpers (exportadas p/ teste) ─────────────────────────────────────

/**
 * Lê o marker `.prismanage/ide-worktree.json`. Retorna null se ausente/inválido.
 * @param {string} repoRoot
 * @returns {{ path: string, branch: string, editor?: string }|null}
 */
export function readIdeMarker(repoRoot) {
  try {
    const raw = fs.readFileSync(path.join(repoRoot, MARKER_REL), 'utf-8');
    const parsed = JSON.parse(raw);
    if (
      parsed
      && typeof parsed === 'object'
      && typeof parsed.path === 'string'
      && typeof parsed.branch === 'string'
    ) {
      return parsed;
    }
  } catch { /* marker ausente ou corrompido — fail-open */ }
  return null;
}

/**
 * Escreve o marker IDE de forma atômica (tmp + rename). Best-effort.
 * @param {string} repoRoot
 * @param {{ path: string, branch: string, editor?: string }} data
 */
export function writeIdeMarker(repoRoot, data) {
  try {
    const markerPath = path.join(repoRoot, MARKER_REL);
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    const tmp = `${markerPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf-8');
    fs.renameSync(tmp, markerPath);
  } catch { /* best-effort */ }
}

/**
 * `git checkout <branch>` na worktree IDE. Fail-open: retorna { ok, stderr }.
 * @param {string} wtPath
 * @param {string} branch
 * @returns {{ ok: boolean, stderr?: string }}
 */
export function checkoutBranch(wtPath, branch) {
  const r = spawnSync('git', ['checkout', branch], {
    cwd: wtPath,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.status === 0) return { ok: true };
  return { ok: false, stderr: (r.stderr || '').trim() };
}

/**
 * Resolve a raiz do repo a partir de `cwd`. Mesmo comportamento de pre-merge-ide.
 * @param {string} [cwd]
 * @returns {string|null}
 */
export function resolveRepoRoot(cwd) {
  const start = cwd || process.cwd();
  if (fs.existsSync(path.join(start, MARKER_REL))) return start;
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: start,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (r.status === 0 && r.stdout?.trim()) return path.resolve(r.stdout.trim());
  return null;
}

// ─── Entry point (exportado) ────────────────────────────────────────────────

/**
 * Re-attacha a worktree IDE na branch de integração (master) após o merge.
 * Fail-open: qualquer erro vira log em stderr + retorno { ok: true, action: 'none' }.
 *
 * @param {string} [cwd] — repo root (default process.cwd())
 * @returns {{ ok: true, action: 'reattached'|'skipped'|'none', message?: string }}
 */
export function run(cwd) {
  const repoRoot = resolveRepoRoot(cwd);
  if (!repoRoot) return { ok: true, action: 'none' };

  const marker = readIdeMarker(repoRoot);
  if (!marker) return { ok: true, action: 'none' };

  const idePath = marker.path;
  if (!fs.existsSync(idePath)) return { ok: true, action: 'none' };

  const targetBranch = marker.branch; // ex.: 'master'
  const co = checkoutBranch(idePath, targetBranch);
  if (!co.ok) {
    process.stderr.write(
      `post-merge-ide: falha ao re-attachar em ${targetBranch}: ${co.stderr} — rode: prismanage agent sync ide\n`,
    );
    return { ok: true, action: 'skipped', message: `checkout falhou: ${co.stderr}` };
  }

  // Atualiza o marker (branch: targetBranch, path inalterado; preserva editor se houver).
  const updated = { path: marker.path, branch: targetBranch };
  if (marker.editor) updated.editor = marker.editor;
  writeIdeMarker(repoRoot, updated);

  return { ok: true, action: 'reattached', message: `Worktree IDE re-attachada em ${targetBranch}` };
}

// ─── CLI direto (node post-merge-ide.mjs) ───────────────────────────────────
function isDirectInvocation() {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  const result = run(process.argv[2]);
  if (result.action !== 'none') {
    process.stderr.write(`post-merge-ide: ${result.message}\n`);
  }
  process.exit(0);
}

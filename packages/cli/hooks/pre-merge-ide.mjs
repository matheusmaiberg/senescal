#!/usr/bin/env node
/**
 * pre-merge-ide.mjs — Hook `pre-merge-commit`: detacha a worktree IDE antes do
 * merge, quando ela está com checkout na branch de integração (master).
 *
 * PORQUÊ (modelo master-fixo, #300, #308): a worktree IDE é a ÚNICA worktree
 * legítima com `master` checked-out (para o VS Code não mostrar "detached
 * HEAD"). Antes do merge na master, é preciso liberar o ref — senão o
 * `git branch -f master origin/master` do pós-merge falha ("branch is checked
 * out in worktree"). Este hook faz o detach automático; o post-merge-ide.mjs
 * re-attacha no novo topo depois.
 *
 * Fail-open (exit 0 sempre): hooks não devem bloquear o merge por causa da IDE.
 * Se o marker não existe, a árvore está suja, o git falha — todos esses casos
 * viram log em stderr + exit 0. O `sync done` original tolera falha do mesmo
 * jeito (apenas warn).
 *
 * Standalone (zero deps): lê o marker direto, roda `git` por spawnSync.
 * Funciona mesmo sem o prismanage no PATH. Pode ser invocado por:
 *   - `git` (via `pre-merge-commit` hook)
 *   - `node pre-merge-ide.mjs [cwd]` (CLI direto, p/ testes)
 *   - `import()` de pre-merge-commit.cjs / testes unitários
 *
 * Exporta `run(cwd)` p/ reuso testável (mesma API do post-merge-ide.mjs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MARKER_REL = path.join('.prismanage', 'ide-worktree.json');

// ─── Pure helpers (exportadas p/ teste) ─────────────────────────────────────

/**
 * Lê o marker `.prismanage/ide-worktree.json` a partir da raiz do repo.
 * Retorna null se ausente, ilegível ou com formato inválido.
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
 * `git status --porcelain` vazio = árvore limpa.
 * @param {string} wtPath
 * @returns {boolean}
 */
export function isTreeClean(wtPath) {
  const r = spawnSync('git', ['status', '--porcelain'], {
    cwd: wtPath,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return r.status === 0 && (r.stdout || '').trim() === '';
}

/**
 * Branch atual de uma worktree. Retorna null se detached ou não-repo.
 * @param {string} wtPath
 * @returns {string|null}
 */
export function currentBranch(wtPath) {
  const r = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: wtPath,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.status !== 0) return null;
  const out = (r.stdout || '').trim();
  if (!out || out === 'HEAD') return null; // detached
  return out;
}

/**
 * `git checkout --detach HEAD` na worktree. Fail-open: retorna { ok, stderr }.
 * @param {string} wtPath
 * @returns {{ ok: boolean, stderr?: string }}
 */
export function detachHead(wtPath) {
  const r = spawnSync('git', ['checkout', '--detach', 'HEAD'], {
    cwd: wtPath,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.status === 0) return { ok: true };
  return { ok: false, stderr: (r.stderr || '').trim() };
}

/**
 * Resolve o path da raiz do repo a partir de `cwd`.
 * 1. `cwd` (diretado pelo chamador, ou process.cwd()) — se tiver marker, é o root
 * 2. `git rev-parse --show-toplevel` (fallback para repos sem marker ainda)
 * 3. null (não-repo → nenhum marker)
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
 * Executa o detach pre-merge da worktree IDE.
 * Fail-open: qualquer erro vira log em stderr + retorno { ok: true, action: 'none' }.
 * @param {string} [cwd] — repo root (default process.cwd())
 * @returns {{ ok: true, action: 'detached'|'skipped'|'none', message?: string }}
 */
export function run(cwd) {
  const repoRoot = resolveRepoRoot(cwd);
  if (!repoRoot) return { ok: true, action: 'none' };

  const marker = readIdeMarker(repoRoot);
  if (!marker) return { ok: true, action: 'none' };

  const idePath = marker.path;
  if (!fs.existsSync(idePath)) return { ok: true, action: 'none' };

  const branch = currentBranch(idePath);
  if (branch !== marker.branch) {
    // já detached ou em outra branch — não há o que fazer
    return { ok: true, action: 'skipped', message: `IDE não está em ${marker.branch} (está em ${branch ?? 'detached'})` };
  }

  if (!isTreeClean(idePath)) {
    process.stderr.write(`pre-merge-ide: worktree IDE suja — pulando detach (e pulando re-attach)\n`);
    return { ok: true, action: 'skipped', message: 'árvore IDE suja' };
  }

  const d = detachHead(idePath);
  if (!d.ok) {
    process.stderr.write(`pre-merge-ide: falha ao detachar: ${d.stderr} — seguindo sem re-attach\n`);
    return { ok: true, action: 'skipped', message: `detach falhou: ${d.stderr}` };
  }
  return { ok: true, action: 'detached', message: 'Worktree IDE detached antes do merge' };
}

// ─── CLI direto (node pre-merge-ide.mjs) ────────────────────────────────────
// Só roda quando executado como script (não quando importado como módulo).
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
    process.stderr.write(`pre-merge-ide: ${result.message}\n`);
  }
  process.exit(0);
}

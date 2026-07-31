#!/usr/bin/env node
/**
 * pre-merge-ide.mjs — Hook `pre-merge-commit`: detacha a worktree IDE antes do
 * merge, quando ela está com checkout na branch de integração (master).
 *
 * IMPORTANTE (#308, review c1): este hook só dispara em `git merge` LOCAL
 * (githooks(5)). O fluxo automatizado `sync done` usa `gh pr merge`, que é
 * API do GitHub — NÃO dispara este hook. O mecanismo PRINCIPAL do
 * detach/reattach está em `src/agent/sync/ide-merge-hooks.mjs` (chamado
 * explicitamente por `done.mjs`). Este arquivo é feature COMPLEMENTAR para
 * usuários que fazem `git merge` local manual.
 *
 * Fail-open (exit 0 sempre): hooks não devem bloquear o merge por causa da IDE.
 * Standalone (zero deps): lê o marker direto, roda `git` por spawnSync.
 *
 * Pode ser invocado por:
 *   - `git` (via `pre-merge-commit` hook)
 *   - `node pre-merge-ide.mjs [cwd]` (CLI direto, p/ testes)
 *   - `import()` de pre-merge-commit.cjs / testes unitários
 *
 * Reexporta as funções puras de `ide-merge-hooks.mjs` (DRY — fonte única).
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Fonte única das funções puras (DRY). O entry point `run(cwd)` abaixo é um
// fino wrapper que resolve o repo root e delega para preMergeDetach().
import {
  preMergeDetach,
  resolveRepoRoot,
  readIdeMarker,
  writeIdeMarker,
  isTreeClean,
  currentBranch,
  detachHead,
  checkoutBranch,
} from '../src/agent/sync/ide-merge-hooks.mjs';

// Re-exporta as funções puras p/ testes (hooks-ide.test.mjs importa daqui).
export {
  readIdeMarker,
  writeIdeMarker,
  isTreeClean,
  currentBranch,
  detachHead,
  checkoutBranch,
  resolveRepoRoot,
};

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

  // Resolve integ a partir do marker (hook standalone não tem acesso ao
  // ctx.config do done.mjs). preMergeDetach usa integ para validar que o
  // marker.branch bate com a branch que vai ser merged.
  const marker = readIdeMarker(repoRoot);
  if (!marker) return { ok: true, action: 'none' };

  return preMergeDetach(repoRoot, marker.branch);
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

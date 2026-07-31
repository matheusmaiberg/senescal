#!/usr/bin/env node
/**
 * post-merge-ide.mjs — Hook `post-merge`: re-attacha a worktree IDE na branch
 * de integração (master) após o merge, no novo topo.
 *
 * IMPORTANTE (#308, review c1): este hook só dispara em `git merge` LOCAL
 * (githooks(5)). O fluxo automatizado `sync done` usa `gh pr merge`, que é
 * API do GitHub — NÃO dispara este hook. O mecanismo PRINCIPAL do
 * detach/reattach está em `src/agent/sync/ide-merge-hooks.mjs` (chamado
 * explicitamente por `done.mjs`). Este arquivo é feature COMPLEMENTAR para
 * usuários que fazem `git merge` local manual.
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
 * Reexporta as funções puras de `ide-merge-hooks.mjs` (DRY — fonte única).
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Fonte única das funções puras (DRY). O entry point `run(cwd)` abaixo é um
// fino wrapper que resolve o repo root e delega para postMergeReattach().
import {
  postMergeReattach,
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
 * Re-attacha a worktree IDE na branch de integração (master) após o merge.
 * Fail-open: qualquer erro vira log em stderr + retorno { ok: true, action: 'none' }.
 *
 * @param {string} [cwd] — repo root (default process.cwd())
 * @returns {{ ok: true, action: 'reattached'|'skipped'|'none', message?: string }}
 */
export function run(cwd) {
  const repoRoot = resolveRepoRoot(cwd);
  if (!repoRoot) return { ok: true, action: 'none' };

  // Resolve integ a partir do marker (hook standalone não tem acesso ao
  // ctx.config do done.mjs). postMergeReattach usa integ para validar que o
  // marker.branch bate com a branch de integração.
  const marker = readIdeMarker(repoRoot);
  if (!marker) return { ok: true, action: 'none' };

  return postMergeReattach(repoRoot, marker.branch);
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

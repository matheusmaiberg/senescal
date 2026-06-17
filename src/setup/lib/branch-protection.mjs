/**
 * setup/lib/branch-protection — Lógica compartilhada de merge settings e branch protection.
 *
 * Consumida por:
 *   - setup/run/github.mjs        (passo automático do setup completo)
 *   - setup/create/github-branch-protection.mjs  (comando standalone)
 */

import { execSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const REQUIRED_CHECKS = ['Cloudflare Pages'];
export const PROTECTED_BRANCH = 'master';

function sh(cmd) {
  return execSync(cmd, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 20000 }).trim();
}

/**
 * Desabilita squash e rebase merge — só merge commit permitido.
 * @returns {{ ok: boolean, message: string }}
 */
export function applyMergeSettings(owner, name, { dryRun = false } = {}) {
  if (dryRun) {
    return { ok: true, message: `[dry-run] PATCH repos/${owner}/${name}: só merge commit` };
  }
  try {
    sh(`gh api repos/${owner}/${name} --method PATCH \
      --field allow_squash_merge=false \
      --field allow_rebase_merge=false \
      --field allow_merge_commit=true`);
    return { ok: true, message: 'Merge settings: só merge commit (squash e rebase desabilitados)' };
  } catch {
    return { ok: false, message: '⚠ Merge settings: falhou (sem permissão de admin?)' };
  }
}

/**
 * Cria/atualiza branch protection rule em `branch`.
 * Exige PR + checks passando + bloqueia push direto.
 * @returns {{ ok: boolean, message: string }}
 */
export function applyBranchProtection(owner, name, branch = PROTECTED_BRANCH, { dryRun = false } = {}) {
  if (dryRun) {
    return {
      ok: true,
      message: `[dry-run] PUT branches/${branch}/protection: PR + ${REQUIRED_CHECKS.join(', ')} + sem push direto`,
    };
  }
  const payload = {
    required_status_checks: { strict: true, contexts: REQUIRED_CHECKS },
    enforce_admins: true,
    required_pull_request_reviews: { required_approving_review_count: 0, dismiss_stale_reviews: false },
    restrictions: null,
    required_linear_history: false,
    allow_force_pushes: false,
    allow_deletions: false,
  };
  const tmpFile = join(tmpdir(), 'prismanage-bp.json');
  try {
    writeFileSync(tmpFile, JSON.stringify(payload));
    sh(`gh api repos/${owner}/${name}/branches/${branch}/protection --method PUT --input "${tmpFile}"`);
    return { ok: true, message: `Branch protection em '${branch}': PR + ${REQUIRED_CHECKS.join(', ')} + push direto bloqueado` };
  } catch {
    return { ok: false, message: '⚠ Branch protection: falhou (GitHub Free em repo privado requer upgrade)' };
  } finally {
    try { unlinkSync(tmpFile); } catch { /* ignora */ }
  }
}

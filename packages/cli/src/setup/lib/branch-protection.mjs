/**
 * setup/lib/branch-protection — Lógica compartilhada de merge settings e branch protection.
 *
 * Consumida por:
 *   - setup/run/github.mjs        (passo automático do setup completo)
 *   - setup/create/github-branch-protection.mjs  (comando standalone)
 */

import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ghCli } from '../../github/lib/sh.mjs';

// Checks obrigatórios são POR REPO (config `setup.requiredChecks`), NÃO hardcoded:
// um repo CLI/lib não tem "Cloudflare Pages" — forçar isso trava o master (check
// que nunca roda + enforce_admins). Default vazio = PR + sem push direto, sem
// status check obrigatório. O consumidor passa os checks reais do config.
export const REQUIRED_CHECKS = [];
export const PROTECTED_BRANCH = 'master';

/**
 * Desabilita squash e rebase merge — só merge commit permitido.
 * @returns {{ ok: boolean, message: string }}
 */
export function applyMergeSettings(owner, name, { dryRun = false } = {}) {
  if (dryRun) {
    return { ok: true, message: `[dry-run] PATCH repos/${owner}/${name}: só merge commit` };
  }
  try {
    ghCli([
      'api', `repos/${owner}/${name}`,
      '--method', 'PATCH',
      '--field', 'allow_squash_merge=false',
      '--field', 'allow_rebase_merge=false',
      '--field', 'allow_merge_commit=true',
    ], { timeout: 20000 });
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
export function applyBranchProtection(owner, name, branch = PROTECTED_BRANCH, { dryRun = false, checks = REQUIRED_CHECKS } = {}) {
  const label = checks.length ? checks.join(', ') : 'sem checks obrigatórios';
  if (dryRun) {
    return {
      ok: true,
      message: `[dry-run] PUT branches/${branch}/protection: PR + ${label} + sem push direto`,
    };
  }
  const payload = {
    // Sem checks configurados ⇒ null (não exige status check inexistente que
    // travaria o merge com enforce_admins). Com checks ⇒ exige-os (strict).
    required_status_checks: checks.length ? { strict: true, contexts: checks } : null,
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
    ghCli([
      'api', `repos/${owner}/${name}/branches/${branch}/protection`,
      '--method', 'PUT',
      '--input', tmpFile,
    ], { timeout: 20000 });
    return { ok: true, message: `Branch protection em '${branch}': PR + ${label} + push direto bloqueado` };
  } catch {
    return { ok: false, message: '⚠ Branch protection: falhou (GitHub Free em repo privado requer upgrade)' };
  } finally {
    try { unlinkSync(tmpFile); } catch { /* ignora */ }
  }
}

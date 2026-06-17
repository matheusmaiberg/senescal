/**
 * setup/create/github-branch-protection — Configura proteção de branch e merge settings.
 *
 * Comando: prismanage setup create github-branch-protection [--dry-run]
 *
 * Requer `gh` autenticado com scope `repo`.
 */

import { execSync } from 'node:child_process';
import { applyMergeSettings, applyBranchProtection, PROTECTED_BRANCH, REQUIRED_CHECKS } from '../lib/branch-protection.mjs';

function sh(cmd) {
  return execSync(cmd, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 20000 }).trim();
}

export default {
  name: 'setup-create-github-branch-protection',
  description: 'Configura branch protection (master) e merge settings (só merge commit)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { config, args } = ctx;
    const { dryRun } = args;
    const repo = config.repo ?? {};
    const owner = repo.owner ?? 'groufy';
    const name = repo.name ?? 'fimdatrilha.com.br';
    const steps = [];

    // Verificar scope `repo`
    let scopes = [];
    try {
      const status = sh('gh auth status');
      const m = status.match(/Token scopes:\s*(.+)/i);
      if (m) scopes = m[1].split(',').map((s) => s.trim().replace(/['"]/g, ''));
    } catch {
      return { ok: false, message: 'gh não autenticado', fix_hint: 'gh auth login', steps };
    }
    if (!scopes.includes('repo')) {
      return {
        ok: false,
        message: 'Falta o scope `repo` para alterar configurações do repositório',
        fix_hint: 'gh auth refresh -s repo',
        details: [`scopes atuais: ${scopes.join(', ') || '?'}`],
        steps,
      };
    }

    const merge = applyMergeSettings(owner, name, { dryRun });
    steps.push(merge.message);

    const protection = applyBranchProtection(owner, name, PROTECTED_BRANCH, { dryRun });
    steps.push(protection.message);

    return {
      ok: merge.ok && protection.ok,
      dry_run: dryRun,
      message: dryRun
        ? `Plano pronto para ${owner}/${name}@${PROTECTED_BRANCH}`
        : `Branch protection configurada em ${owner}/${name}@${PROTECTED_BRANCH}`,
      details: [...steps, `checks: ${REQUIRED_CHECKS.join(', ')}`],
      steps,
    };
  },
};

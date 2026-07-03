/**
 * setup/create/github-branch-protection — Configura proteção de branch e merge settings.
 *
 * Comando: prismanage setup create github-branch-protection [--dry-run]
 *
 * Requer `gh` autenticado com scope `repo`.
 */

import { ghCli } from '../../github/lib/sh.mjs';
import { applyMergeSettings, applyBranchProtection, PROTECTED_BRANCH, REQUIRED_CHECKS } from '../lib/branch-protection.mjs';

export default {
  name: 'setup-create-github-branch-protection',
  description: 'Configura branch protection (master) e merge settings (só merge commit)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { config, args } = ctx;
    const { dryRun } = args;
    const repo = config.repo ?? {};
    const owner = repo.owner;
    const name = repo.name;
    const steps = [];

    // Plugin de escrita: owner/name precisam existir de entrada. Guard fail-loud
    // inline (sem fallback de projeto alheio).
    if (!owner || !name) {
      return {
        ok: false,
        message: 'repo.owner/name ausente em .prismanage/config.json',
        fix_hint: 'preencha o bloco repo e rode prismanage setup check github',
        steps,
      };
    }

    // Verificar scope `repo`
    let scopes = [];
    try {
      const status = ghCli(['auth', 'status'], { timeout: 15000 });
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

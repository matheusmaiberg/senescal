/**
 * agent/sync/merge.mjs — Integra a branch de um agente na branch de integração.
 *
 * Comando: prismanage agent sync merge <nome> [--dry-run]
 *
 *   --dry-run → prevê conflitos via `git merge-tree`, SEM tocar em nada.
 *   real      → integra de forma segura (worktree efêmera); se a branch de
 *               integração estiver em uso por outra worktree (ex.: master na aba
 *               principal), não move nada e devolve status 'pending'.
 *
 * Nunca toca o working dir principal nem a worktree de outro agente.
 */

import { validateName, branchExists, branchName, previewMerge, mergeAgent, agentConfig } from '../lib/worktree.mjs';

export default {
  name: 'agent-sync-merge',
  description: 'Integra a branch de um agente na branch de integração (--dry-run prevê conflitos sem mexer)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const name = ctx.args.positional[0];
    const { dryRun } = ctx.args;
    const cfg = agentConfig(ctx);

    const nameErr = validateName(name);
    if (nameErr) return { ok: false, message: nameErr, fix_hint: 'Uso: prismanage agent sync merge <nome> [--dry-run]' };

    const branch = branchName(ctx, name);
    if (!branchExists(ctx, branch)) {
      return { ok: false, message: `Agente "${name}" não tem branch ${branch}.`, fix_hint: 'Veja: prismanage agent check list' };
    }

    if (dryRun) {
      const p = previewMerge(ctx, name);
      if (p.cleanlyMerges) {
        return {
          ok: true,
          dry_run: true,
          message: `[dry-run] ${branch} integra LIMPO em ${cfg.integrationBranch}`,
          details: ['Sem conflitos previstos.'],
        };
      }
      return {
        ok: false,
        dry_run: true,
        message: `[dry-run] ${p.conflicts.length} conflito(s) previsto(s) ao integrar em ${cfg.integrationBranch}`,
        details: p.conflicts,
        fix_hint: 'Resolva esses arquivos na worktree do agente (ou alinhe com o outro agente) antes do merge.',
      };
    }

    const r = mergeAgent(ctx, name);

    if (r.status === 'conflict') {
      return {
        ok: false,
        message: `Conflito ao integrar ${r.branch} em ${r.integrationBranch} (${r.conflicts.length} arquivo(s)). Nada foi alterado.`,
        details: r.conflicts,
        fix_hint: 'Resolva os conflitos na worktree do agente e tente de novo.',
      };
    }
    if (r.status === 'pending') {
      return {
        ok: true,
        message: `Merge LIMPO, mas ${r.integrationBranch} está checked-out numa worktree (ex.: aba principal) — não movi automaticamente.`,
        details: [
          `${r.branch} integra sem conflito.`,
          `Modelo master-fixo: libere o ref detachando o dir principal e rode de novo —`,
          `  prismanage agent sync detach        (na aba principal)`,
          `  prismanage agent sync merge ${name}`,
        ],
        fix_hint: `Rode "prismanage agent sync detach" no dir principal p/ que ${r.integrationBranch} nunca segure o ref.`,
      };
    }
    return {
      ok: true,
      message: `Integrado: ${r.branch} → ${r.integrationBranch} (${r.sha?.slice(0, 8)})`,
      details: [`A worktree do agente continua ativa. Para encerrar: prismanage agent sync finish ${name}`],
      sha: r.sha,
    };
  },
};

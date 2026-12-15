/**
 * agent/sync/merge.mjs — Integra a branch de um agente na branch de integração.
 *
 * Comando: senescal agent sync merge <nome> [--dry-run]
 *
 *   --dry-run → prevê conflitos via `git merge-tree`, SEM tocar em nada.
 *   real      → integra de forma segura (worktree efêmera); se a branch de
 *               integração estiver em uso por outra worktree (ex.: master na aba
 *               principal), não move nada e devolve status 'pending'.
 *
 * Nunca toca o working dir principal nem a worktree de outro agente.
 */

import { validateName, canonicalAgentName, branchExists, branchName, previewMerge, mergeAgent, agentConfig, isBranchCheckedOut, git } from '../lib/worktree.mjs';

/** Aceita o id prefixado como o `check list` exibe ("agent/foo" → "foo"). */
function stripBranchPrefix(raw, cfg) {
  const s = String(raw ?? '');
  return cfg.branchPrefix && s.startsWith(cfg.branchPrefix) ? s.slice(cfg.branchPrefix.length) : s;
}

/**
 * Equivalência numérica entre nomes de issue: o `start` PRESERVA zeros à
 * esquerda ("042" → issue-042), então "42", "042" e "issue-042" têm de
 * resolver para o MESMO agente existente — casa por número contra as
 * branches reais, não por padding. Match exato sempre vence.
 */
function resolveExistingName(ctx, cfg, canonical) {
  if (branchExists(ctx, branchName(ctx, canonical))) return canonical;
  const m = /^issue-0*(\d+)$/.exec(canonical);
  if (!m) return canonical;
  const res = git(['branch', '--list', `${cfg.branchPrefix}*`], { cwd: ctx.paths.root, allowFail: true });
  if (!res.ok) return canonical;
  for (const line of res.stdout.split('\n')) {
    // Branch checked-out em outra worktree vem prefixada com '+', a atual com '*'.
    const b = line.trim().replace(/^[*+]\s*/, '');
    if (!b.startsWith(cfg.branchPrefix)) continue;
    const n = b.slice(cfg.branchPrefix.length);
    const mm = /^issue-0*(\d+)$/.exec(n);
    if (mm && mm[1] === m[1]) return n;
  }
  return canonical;
}

export default {
  name: 'agent-sync-merge',
  description: 'Integra a branch de um agente na branch de integração (--dry-run prevê conflitos sem mexer)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const rawName = ctx.args.positional[0];
    const { dryRun } = ctx.args;
    const cfg = agentConfig(ctx);

    const stripped = stripBranchPrefix(rawName, cfg);
    const nameErr = validateName(stripped);
    if (nameErr) return { ok: false, message: nameErr, fix_hint: 'Uso: senescal agent sync merge <nome> [--dry-run]' };

    // Canonicaliza na entrada ("42" → "issue-42", como o start) ANTES de derivar
    // a branch — senão `merge 42` procura a branch inexistente agent/42. O
    // alias sem zeros cobre o inverso (start "042" criou issue-042).
    const canonical = canonicalAgentName(stripped);
    const name = resolveExistingName(ctx, cfg, canonical);

    const branch = branchName(ctx, name);
    if (!branchExists(ctx, branch)) {
      return { ok: false, message: `Agente "${name}" não tem branch ${branch}.`, fix_hint: 'Veja: senescal agent check list' };
    }

    if (dryRun) {
      let p;
      try {
        p = previewMerge(ctx, name);
      } catch (err) {
        return {
          ok: false,
          dry_run: true,
          message: `[dry-run] Não foi possível prever o merge de ${branch} em ${cfg.integrationBranch}.`,
          details: [err.message],
          fix_hint: `Confira se a branch de integração "${cfg.integrationBranch}" existe localmente.`,
        };
      }
      if (p.cleanlyMerges) {
        // O preview (merge-tree) só fala de conflito; o run real ainda pode
        // parar em 'pending' com a integração checked-out. O dry-run tem de
        // prever os DOIS desfechos, senão promete integração que não faria.
        if (isBranchCheckedOut(ctx, cfg.integrationBranch)) {
          return {
            ok: true,
            dry_run: true,
            message: `[dry-run] ${branch} integra limpo em ${cfg.integrationBranch}, mas ${cfg.integrationBranch} está checked-out — pending: o run real NÃO integraria agora`,
            details: [
              'Sem conflitos previstos.',
              `Modelo master-fixo: rode "senescal agent sync detach" no dir principal e rode o merge de novo.`,
            ],
          };
        }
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

    let r;
    try {
      r = mergeAgent(ctx, name);
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao integrar ${branch} em ${cfg.integrationBranch}: ${err.message}`,
        fix_hint: `Confira se a branch de integração "${cfg.integrationBranch}" existe localmente (veja: senescal agent check list).`,
      };
    }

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
          `  senescal agent sync detach        (na aba principal)`,
          `  senescal agent sync merge ${name}`,
        ],
        fix_hint: `Rode "senescal agent sync detach" no dir principal p/ que ${r.integrationBranch} nunca segure o ref.`,
      };
    }
    return {
      ok: true,
      message: `Integrado: ${r.branch} → ${r.integrationBranch} (${r.sha?.slice(0, 8)})`,
      details: [`A worktree do agente continua ativa. Para encerrar: senescal agent sync finish ${name}`],
      sha: r.sha,
    };
  },
};

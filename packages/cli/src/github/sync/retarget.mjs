/**
 * github/sync/retarget.mjs — Retargeta a BASE de um PR já aberto (stacked PRs)
 *
 * Comando: prismanage github sync retarget <#PR> --base <ref>
 *
 * Muda a base de um PR via REST PATCH repos/O/R/pulls/<n> (-f base=<ref>) —
 * NUNCA `gh pr edit --base`, que aciona o GraphQL de Projects (classic)
 * deprecado e quebra em alguns repos (reproduzido no PR #194). Mesmo motivo
 * pelo qual `sync pr` aplica milestone via setMilestone() (REST PATCH) em vez
 * de `gh pr edit --milestone`. (falha sync-sem-retarget-base-pr, app-layer/f1.)
 */

import { requireToken } from '../lib/github.mjs';
import { ghCli } from '../lib/sh.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';

/**
 * Normaliza/valida os argumentos do retarget. Puro (sem rede).
 * @param {{ prNumber: unknown, baseRef: unknown }} input
 * @returns {{ ok: true, prNumber: number, baseRef: string }
 *          | { ok: false, message: string, fix_hint?: string }}
 */
export function buildRetargetPlan({ prNumber, baseRef } = {}) {
  const n = Number(prNumber);
  if (!Number.isInteger(n) || n <= 0) {
    return {
      ok: false,
      message: `Número de PR inválido: ${JSON.stringify(prNumber)}`,
      fix_hint: 'Uso: prismanage github sync retarget <#PR> --base <ref>',
    };
  }
  const ref = typeof baseRef === 'string' ? baseRef.trim() : '';
  if (!ref) {
    return {
      ok: false,
      message: '--base <ref> é obrigatório (branch de destino da base do PR)',
      fix_hint: 'Ex.: prismanage github sync retarget 194 --base master',
    };
  }
  return { ok: true, prNumber: n, baseRef: ref };
}

/**
 * Args do `gh api` p/ o PATCH da base. Puro — testável e prova que NÃO usa
 * `gh pr edit --base` (evita o bug do GraphQL/Projects classic).
 * @returns {string[]}
 */
export function buildRetargetRestArgs(owner, name, prNumber, baseRef) {
  return ['api', `repos/${owner}/${name}/pulls/${prNumber}`, '-X', 'PATCH', '-f', `base=${baseRef}`];
}

/** Efeito: PATCH da base do PR via REST. */
function retargetPRBase(prNumber, baseRef, { cwd } = {}) {
  return ghCli(buildRetargetRestArgs(REPO_OWNER, REPO_NAME, prNumber, baseRef), { cwd });
}

export default {
  name: 'github-sync-retarget',
  description: 'Retargeta a base de um PR aberto (stacked) via REST PATCH — não usa gh pr edit',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const auth = requireToken();
    if (!auth.ok) return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };

    const positional = args.positional[0];
    const numMatch = positional ? String(positional).match(/^#?(\d+)$/) : null;
    const plan = buildRetargetPlan({
      prNumber: numMatch ? Number(numMatch[1]) : positional,
      baseRef: args.flags?.base,
    });
    if (!plan.ok) return plan;

    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] Retargetaria a base do PR #${plan.prNumber} → ${plan.baseRef}`,
        details: [
          `PATCH repos/${REPO_OWNER}/${REPO_NAME}/pulls/${plan.prNumber} (base=${plan.baseRef})`,
          'Via REST (não usa gh pr edit --base — evita GraphQL/Projects classic)',
        ],
      };
    }

    log.info(`Retargetando base do PR #${plan.prNumber} → ${plan.baseRef}...`);
    try {
      retargetPRBase(plan.prNumber, plan.baseRef, { cwd: paths.root });
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao retargetar a base do PR #${plan.prNumber}: ${err.message}`,
        fix_hint: `Confirme que o PR #${plan.prNumber} está aberto e que a base '${plan.baseRef}' existe no remoto`,
      };
    }

    return {
      ok: true,
      message: `Base do PR #${plan.prNumber} retargetada para ${plan.baseRef}`,
      pr_number: plan.prNumber,
      base_ref: plan.baseRef,
      details: [`PR #${plan.prNumber} → base ${plan.baseRef}`],
    };
  },
};

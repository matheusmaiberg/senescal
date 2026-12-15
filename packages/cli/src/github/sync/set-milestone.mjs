/**
 * github/sync/set-milestone.mjs — Atribui uma issue existente a um milestone
 *
 * Comando: senescal github sync set-milestone <issue> <milestoneQuery> [--dry-run]
 *   <issue>          = número ou #N (ex.: 531, #531)
 *   <milestoneQuery> = substring do título do milestone (como no milestone-close)
 *
 * Fluxo:
 *   1. requireToken (gh autenticado)
 *   2. parse puro dos posicionais (parseSetMilestoneArgs) — sem rede
 *   3. Valida issue aberta via plugin-kit (requireIssueArg + requireOpenIssue)
 *   4. resolveMilestone(query) — erro → ok:false + fix_hint
 *   5. Milestone fechado → ok:false acionável (não atribuir a milestone fechado)
 *   6. --dry-run lista a ação sem executar
 *   7. setMilestone(issueNumber, milestone.number) via PATCH REST
 *
 * Limitação conhecida (fora de escopo): REMOVER o milestone de uma issue
 * (milestone=null) não é suportado — o helper `setMilestone` usa `-f milestone=<n>`
 * do ghCli, que não expressa null com segurança. Para remover, use a UI/API.
 */

import { requireToken } from '../lib/github.mjs';
import { requireIssueArg, requireOpenIssue, fail, succeed } from '../lib/plugin-kit.mjs';
import { resolveMilestone, setMilestone } from '../lib/milestones.mjs';

const USAGE = 'Uso: senescal github sync set-milestone <issue> <milestoneQuery> [--dry-run]';

/**
 * Parse puro dos posicionais de `sync set-milestone`. Sem rede — testável isolado.
 * @param {unknown} positionals — ex.: args.positional do runner
 * @returns {{ ok: true, issueNumber: number, query: string } | { ok: false, message: string, fix_hint: string }}
 */
export function parseSetMilestoneArgs(positionals) {
  const list = Array.isArray(positionals) ? positionals : [];

  if (list.length === 0 || list[0] == null || String(list[0]).trim() === '') {
    return {
      ok: false,
      message: 'Argumento obrigatório: <issue> <milestoneQuery>',
      fix_hint: USAGE,
    };
  }

  const rawIssue = String(list[0]).trim();
  const match = rawIssue.match(/^#?(\d+)$/);
  if (!match) {
    return {
      ok: false,
      message: `Issue inválida: ${JSON.stringify(rawIssue)}`,
      fix_hint: 'Informe o número da issue (ex.: 531 ou #531)',
    };
  }
  const issueNumber = Number(match[1]);
  if (!Number.isSafeInteger(issueNumber) || issueNumber <= 0) {
    return {
      ok: false,
      message: `Issue inválida: ${JSON.stringify(rawIssue)}`,
      fix_hint: 'Informe o número da issue (ex.: 531 ou #531)',
    };
  }

  const query = list[1] == null ? '' : String(list[1]).trim();
  if (!query) {
    return {
      ok: false,
      message: 'Argumento obrigatório: <milestoneQuery>',
      fix_hint: `${USAGE} — ex.: senescal github sync set-milestone 531 "app-layer/f3"`,
    };
  }

  if (list.length > 2) {
    return {
      ok: false,
      message: `Posicionais extras não reconhecidos: ${list.slice(2).map((p) => JSON.stringify(String(p))).join(', ')}`,
      fix_hint: USAGE,
    };
  }

  return { ok: true, issueNumber, query };
}

export default {
  name: 'github-sync-set-milestone',
  description: 'Atribui uma issue existente a um milestone (resolve por substring do título)',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    'senescal github sync set-milestone 531 "app-layer/f3"',
    'senescal github sync set-milestone #531 "app-layer/f3" --dry-run',
  ],

  async run(ctx) {
    const { log, args } = ctx;
    const dryRun = !!(args.dryRun ?? args.dry_run ?? false);

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    const parsed = parseSetMilestoneArgs(args.positional ?? []);
    if (!parsed.ok) return fail(parsed.message, parsed.fix_hint);
    const { issueNumber, query } = parsed;

    const res = requireIssueArg(args, 'sync set-milestone', { withBody: true });
    if (res.fail) return res.fail;
    const meta = res.meta ?? res.issue;

    const openGate = requireOpenIssue(meta, 'sync set-milestone');
    if (openGate.fail) return openGate.fail;

    log.info(`Resolvendo milestone: "${query}"`);
    let milestone;
    try {
      milestone = resolveMilestone(query);
    } catch (err) {
      return fail(
        err.message,
        'Liste os milestones com: senescal github check milestones (use uma substring mais específica)',
      );
    }

    if (milestone.state === 'closed') {
      return fail(
        `Milestone #${milestone.number} "${milestone.title}" está fechado — não atribuir issue a milestone fechado`,
        'Escolha um milestone aberto: senescal github check milestones',
      );
    }

    const current = meta?.milestone
      ? `#${meta.milestone.number} "${meta.milestone.title}"`
      : '(nenhum)';
    const details = [
      `Issue: #${issueNumber}${meta?.title ? ` "${meta.title}"` : ''}`,
      `Milestone atual: ${current}`,
      `Milestone destino: #${milestone.number} "${milestone.title}" (${milestone.state})`,
    ];

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return succeed(
        `dry-run: atribuiria issue #${issueNumber} → milestone #${milestone.number} "${milestone.title}"`,
        {
          dry_run: true,
          issue_number: issueNumber,
          milestone_number: milestone.number,
          milestone_title: milestone.title,
          details: [...details, `Ação: PATCH issues/${issueNumber} milestone=${milestone.number} (não executada)`],
        },
      );
    }

    log.info(`Atribuindo issue #${issueNumber} → milestone #${milestone.number} "${milestone.title}"...`);
    try {
      setMilestone(issueNumber, milestone.number);
    } catch (err) {
      return fail(
        `Falha ao atribuir milestone à issue #${issueNumber}: ${err.message}`,
        'Verifique autenticação e permissões: gh auth status',
      );
    }

    return succeed(`Issue #${issueNumber} → milestone #${milestone.number} "${milestone.title}"`, {
      issue_number: issueNumber,
      milestone_number: milestone.number,
      milestone_title: milestone.title,
      details,
    });
  },
};

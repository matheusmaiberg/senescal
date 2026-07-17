/**
 * github/check/playbook.mjs — Gate determinístico de formato de issue-playbook
 *
 * Valida por código (não por IA) se uma issue está executável por um
 * implementador barato: seções obrigatórias, header, bloco ```gates.
 *
 * Comando: prismanage github check playbook <#issue|numero>
 */

import { validatePlaybook, parseDependsOn, parseGatesBlock } from '../lib/github.mjs';
import { requireAuth, requireIssueArg, requireOpenIssue, fail, succeed } from '../lib/plugin-kit.mjs';

export default {
  name: 'github-check-playbook',
  description: 'Valida o formato playbook de uma issue (seções, header, bloco gates) — gate pré-implementação',
  severity: 'error',
  when: ['manual'],
  supports_dry_run: false,
  usage: [
    'prismanage github check playbook 15',
    'prismanage github check playbook "#15"',
  ],

  async run(ctx) {
    const { log, args } = ctx;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const res = requireIssueArg(args, 'check playbook', { withBody: true });
    if (res.fail) return res.fail;
    const { issue, meta } = res;

    // Gate de state canônico (SFF-002): playbook de issue CLOSED não se aplica.
    const closed = requireOpenIssue({ number: issue.number, state: meta.state }, 'check playbook');
    if (closed.fail) return closed.fail;

    log.info(`Validando playbook da #${issue.number}…`);
    const body = meta.body ?? '';
    const result = validatePlaybook(body);
    const gates = parseGatesBlock(body);
    const deps = parseDependsOn(body);

    const details = [
      `Issue #${issue.number}: ${issue.title}`,
      `Depende de: ${deps.length ? deps.map((d) => `#${d}`).join(', ') : '—'}`,
      `Gates (${gates.length}): ${gates.join(' · ') || '—'}`,
      `Milestone: ${meta.milestone ? `#${meta.milestone.number} "${meta.milestone.title}"` : 'AUSENTE'}`,
    ];

    const problems = [...result.missing];
    if (!meta.milestone) problems.push('milestone ausente');

    if (problems.length > 0) {
      return fail(
        `Issue #${issue.number} NÃO é um playbook executável — falta: ${problems.join('; ')}`,
        'Envie ao spec-planner (fable) para completar antes de implementar',
        { details },
      );
    }

    return succeed(`Issue #${issue.number} é um playbook executável (${gates.length} gate(s))`, {
      issue_number: issue.number,
      gates,
      depends_on: deps,
      details,
      next_command: `prismanage github sync start ${issue.number} → Agent(github-implementor, model=sonnet) → prismanage github check gates ${issue.number}`,
    });
  },
};

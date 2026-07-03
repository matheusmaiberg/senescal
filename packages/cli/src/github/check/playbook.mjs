/**
 * github/check/playbook.mjs — Gate determinístico de formato de issue-playbook
 *
 * Valida por código (não por IA) se uma issue está executável por um
 * implementador barato: seções obrigatórias, header, bloco ```gates.
 *
 * Comando: prismanage github check playbook <#issue|numero>
 */

import { requireToken, resolveIssueRef, validatePlaybook, parseDependsOn, parseGatesBlock } from '../lib/github.mjs';
import { findIssueWithMetadata } from '../lib/github.mjs';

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
    const ref = args.positional[0];

    if (!ref) {
      return {
        ok: false,
        message: 'Argumento obrigatório: número ou título da issue',
        fix_hint: 'Uso: prismanage github check playbook <#issue>',
      };
    }

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    log.info(`Validando playbook de "${ref}"…`);
    let issue;
    try {
      issue = resolveIssueRef(ref);
    } catch (err) {
      return { ok: false, message: err.message };
    }

    const meta = findIssueWithMetadata(issue.number);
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
      return {
        ok: false,
        message: `Issue #${issue.number} NÃO é um playbook executável — falta: ${problems.join('; ')}`,
        fix_hint: 'Envie ao spec-planner (fable) para completar antes de implementar',
        details,
      };
    }

    return {
      ok: true,
      message: `Issue #${issue.number} é um playbook executável (${gates.length} gate(s))`,
      issue_number: issue.number,
      gates,
      depends_on: deps,
      details,
      next_command: `Agent(github-implementor, model=sonnet) com o body da #${issue.number} → depois: prismanage github check gates ${issue.number}`,
    };
  },
};

/**
 * github/sync/state.mjs — Estado do pipeline como label exclusiva no GitHub
 *
 * O estado de cada issue no pipeline (implementing, fix-1, review…) vive como
 * label `pipeline:<estado>` no GitHub — não na memória do workflow. Se o
 * workflow morrer, `check queue` mostra onde parou e o pipeline é retomável.
 *
 * Comando: prismanage github sync state <#issue> <estado>
 * Estados: spec | ready | implementing | fix-1 | fix-2 | review | escalated
 * (issue fechada = done implícito — não há label para isso)
 */

import { setPipelineState, PIPELINE_STATES } from '../lib/github.mjs';
import { requireAuth, requireIssueArg, fail, succeed } from '../lib/plugin-kit.mjs';

const NEXT_BY_STATE = {
  spec: 'spec-planner (fable) completa a issue → prismanage github sync state <n> ready',
  ready: 'prismanage github check playbook <n>',
  implementing: 'Agent(github-implementor, model=sonnet) → prismanage github check gates <n>',
  'fix-1': 'github-implementor corrige os bugs do review → prismanage github check gates <n>',
  'fix-2': 'github-implementor corrige (ÚLTIMO ciclo) → próxima falha escala',
  review: 'Agent(pr-reviewer, model=opus) no diff da branch',
  escalated: 'spec-planner (fable) re-especifica a issue',
};

export default {
  name: 'github-sync-state',
  description: 'Seta o estado do pipeline de uma issue como label exclusiva pipeline:<estado>',
  when: ['manual'],
  supports_dry_run: true,
  usage: [
    `prismanage github sync state 15 implementing   # estados: ${PIPELINE_STATES.join(' | ')}`,
  ],

  async run(ctx) {
    const { log, args } = ctx;
    const state = args.positional[1];

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    if (!state || !PIPELINE_STATES.includes(String(state))) {
      return fail(
        `Estado inválido: "${state ?? ''}"`,
        `Uso: prismanage github sync state <#issue> <${PIPELINE_STATES.join('|')}>`,
      );
    }

    const res = requireIssueArg(args, 'sync state');
    if (res.fail) return res.fail;
    const { issue } = res;

    if (args.dryRun) {
      return succeed(`dry-run: #${issue.number} → pipeline:${state}`, { result: 'dry-run' });
    }

    log.info(`#${issue.number} → pipeline:${state}`);
    const { previous } = setPipelineState(issue.number, String(state));

    return succeed(
      `#${issue.number}: ${previous ?? '(sem estado)'} → pipeline:${state}`,
      {
        issue_number: issue.number,
        state: String(state),
        previous,
        next_command: NEXT_BY_STATE[state]?.replaceAll('<n>', String(issue.number)) ?? null,
      },
    );
  },
};

/**
 * github/check/ears.mjs — Rastreabilidade determinística requisito → issue
 *
 * A descrição do milestone é o contrato da fase (specs-as-milestones): os IDs
 * EARS (`PMS-010`, `BE-001`, …) declarados nela devem estar cobertos por ≥1
 * issue do milestone, e nenhuma issue deve citar ID que a fase não declara.
 *
 * Comando: prismanage github check ears [--milestone <n>]
 */

import { listMilestoneIssues, expandEarsRanges } from '../lib/github.mjs';
import { requireAuth, resolveMilestoneArg, fail, succeed } from '../lib/plugin-kit.mjs';
import { ghCli } from '../lib/sh.mjs';
import { repoPath } from '../lib/config.mjs';

/**
 * Avalia a cobertura EARS de um milestone (lógica pura, testável sem rede).
 * Regras:
 *  - description sem nenhum ID EARS  → milestone bug-driven: gate NÃO se aplica (ok:true).
 *  - description com IDs, algum sem issue → falha (ok:false).
 *  - description com IDs, todos cobertos → sucesso.
 * @param {{ milestoneNumber:number, description:string,
 *           issues:Array<{number:number,title:string,body:string}> }} input
 * @returns {{ ok:boolean, message:string, fix_hint?:string|null,
 *             details?:string[], next_command?:string|null }}
 */
export function evaluateEarsCoverage({ milestoneNumber, description, issues }) {
  const declared = expandEarsRanges(description ?? '');

  if (declared.length === 0) {
    return succeed(
      `Milestone #${milestoneNumber} sem requisitos EARS declarados — não é spec-driven, gate não se aplica`,
      { details: ['Milestone bug-driven (sem IDs EARS na descrição): rastreabilidade requisito→issue não se aplica'] },
    );
  }

  const coverage = new Map(declared.map((id) => [id, []]));
  const undeclared = new Map();
  const declaredPrefixes = new Set(declared.map((id) => id.split('-')[0]));

  for (const issue of issues) {
    for (const id of expandEarsRanges(`${issue.title}\n${issue.body}`)) {
      if (coverage.has(id)) coverage.get(id).push(issue.number);
      else if (declaredPrefixes.has(id.split('-')[0])) {
        if (!undeclared.has(id)) undeclared.set(id, []);
        undeclared.get(id).push(issue.number);
      }
    }
  }

  const uncovered = declared.filter((id) => coverage.get(id).length === 0);
  const details = [
    `Declarados na descrição (${declared.length}): ${declared.join(', ')}`,
    ...declared.map((id) => {
      const by = coverage.get(id);
      return by.length ? `✓ ${id} ← ${by.map((n) => `#${n}`).join(', ')}` : `✗ ${id} — SEM issue`;
    }),
    ...(undeclared.size
      ? [`Citados por issues mas fora da fase: ${[...undeclared.entries()].map(([id, ns]) => `${id} (${ns.map((n) => `#${n}`).join(',')})`).join('; ')}`]
      : []),
  ];

  if (uncovered.length > 0) {
    return fail(
      `${uncovered.length}/${declared.length} requisito(s) EARS sem issue: ${uncovered.join(', ')}`,
      'spec-planner cria as issues faltantes (ou remove o requisito da fase)',
      { details },
    );
  }

  return succeed(`Cobertura EARS completa: ${declared.length}/${declared.length} requisitos com issue`, {
    details,
    next_command: undeclared.size === 0 ? null : `revisar IDs fora da fase (${[...undeclared.keys()].join(', ')})`,
  });
}

export default {
  name: 'github-check-ears',
  description: 'Valida cobertura EARS: todo requisito da descrição do milestone coberto por ≥1 issue, e vice-versa',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false,
  usage: [
    'prismanage github check ears                   # milestone ativo',
    'prismanage github check ears --milestone 2',
  ],

  async run(ctx) {
    const { log, args } = ctx;

    const auth = requireAuth();
    if (auth.fail) return auth.fail;

    const ms = resolveMilestoneArg(args, { usageHint: 'prismanage github check ears --milestone <n>' });
    if (ms.fail) return ms.fail;
    const milestoneNumber = ms.number;

    log.info(`Verificando EARS do milestone #${milestoneNumber}…`);

    const milestone = JSON.parse(ghCli(['api', repoPath('milestones', milestoneNumber)]));
    const issues = listMilestoneIssues(milestoneNumber, { state: 'all' });

    return evaluateEarsCoverage({ milestoneNumber, description: milestone.description ?? '', issues });
  },
};

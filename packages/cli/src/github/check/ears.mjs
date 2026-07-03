/**
 * github/check/ears.mjs — Rastreabilidade determinística requisito → issue
 *
 * A descrição do milestone é o contrato da fase (specs-as-milestones): os IDs
 * EARS (`PMS-010`, `BE-001`, …) declarados nela devem estar cobertos por ≥1
 * issue do milestone, e nenhuma issue deve citar ID que a fase não declara.
 *
 * Comando: prismanage github check ears [--milestone <n>]
 */

import { requireToken, listMilestoneIssues, parseEarsIds } from '../lib/github.mjs';
import { getActiveMilestone } from '../lib/milestones.mjs';
import { ghCli } from '../lib/sh.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';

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

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    let milestoneNumber = args.flags.milestone;
    if (milestoneNumber == null || milestoneNumber === true) {
      const active = getActiveMilestone();
      if (!active) {
        return { ok: false, message: 'Nenhum milestone ativo e --milestone não informado', fix_hint: 'prismanage github check ears --milestone <n>' };
      }
      milestoneNumber = active.number;
    }
    milestoneNumber = Number(milestoneNumber);

    log.info(`Verificando EARS do milestone #${milestoneNumber}…`);

    const milestone = JSON.parse(
      ghCli(['api', `repos/${REPO_OWNER}/${REPO_NAME}/milestones/${milestoneNumber}`]),
    );
    const declared = parseEarsIds(milestone.description ?? '');

    if (declared.length === 0) {
      return {
        ok: false,
        message: `Milestone #${milestoneNumber} não declara nenhum requisito EARS na descrição`,
        fix_hint: 'spec-planner deve escrever a descrição executável (objetivo + EARS + DoD)',
      };
    }

    const issues = listMilestoneIssues(milestoneNumber, { state: 'all' });
    const coverage = new Map(declared.map((id) => [id, []]));
    const undeclared = new Map();

    // Só IDs com prefixo declarado na fase contam como "fora da fase" —
    // evita falso positivo com padrões técnicos (AES-256, SHA-512, ISO-8601…).
    const declaredPrefixes = new Set(declared.map((id) => id.split('-')[0]));

    for (const issue of issues) {
      for (const id of parseEarsIds(`${issue.title}\n${issue.body}`)) {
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
      return {
        ok: false,
        message: `${uncovered.length}/${declared.length} requisito(s) EARS sem issue: ${uncovered.join(', ')}`,
        fix_hint: 'spec-planner cria as issues faltantes (ou remove o requisito da fase)',
        details,
      };
    }

    return {
      ok: true,
      message: `Cobertura EARS completa: ${declared.length}/${declared.length} requisitos com issue`,
      details,
      next_command: undeclared.size === 0 ? null : `revisar IDs fora da fase (${[...undeclared.keys()].join(', ')})`,
    };
  },
};

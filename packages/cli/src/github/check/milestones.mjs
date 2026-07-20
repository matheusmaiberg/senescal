/**
 * github/check/milestones.mjs — Lista milestones com % de progresso
 *
 * Comando: prismanage github check milestones
 *          prismanage github check milestones --all
 *          prismanage github check milestones --verbose
 *          prismanage github check milestones --json
 *
 * Flags:
 *   --all       Inclui milestones fechados (default: só abertos)
 *   --verbose   Anexa a description completa de cada milestone (indentada)
 *   --json      Output JSON bruto
 *
 * Destaca o milestone ativo (lido de .milestone-active.json, zero rede extra).
 * Sem filtros em jq — tudo em JS.
 *
 * Read-only — não modifica nada.
 */

import { requireToken } from '../lib/github.mjs';
import { listMilestonesAsync, getActiveMilestone } from '../lib/milestones.mjs';

/**
 * Monta as linhas de exibição dos milestones (lógica pura, testável sem rede).
 * Não-verbose: byte-idêntico ao comportamento legado. Verbose: anexa a
 * `description` indentada (4 espaços) sob cada milestone; vazia → "(sem descrição)".
 * @param {Array<object>} milestones — objetos REST de milestone
 * @param {{number:number}|null} active — milestone ativo (getActiveMilestone)
 * @param {{ verbose?: boolean }} [opts]
 * @returns {string[]}
 */
export function buildMilestoneLines(milestones, active, { verbose = false } = {}) {
  const lines = [];
  for (const m of milestones) {
    const open   = m.open_issues   ?? 0;
    const closed = m.closed_issues ?? 0;
    const total  = open + closed;
    const pct    = total > 0 ? Math.round((closed / total) * 100) : 0;
    const progress = total > 0 ? `${pct}% (${closed}/${total})` : 'sem issues';

    const isActive  = active && active.number === m.number;
    const activeTag = isActive ? ' [ATIVO]' : '';
    const stateTag  = m.state === 'closed' ? ' [fechado]' : '';
    const due       = m.due_on ? ` · due ${m.due_on.split('T')[0]}` : '';

    lines.push(`#${m.number}${activeTag}${stateTag} ${m.title}${due} — ${progress}`);

    if (verbose) {
      const desc = (m.description ?? '').trim();
      if (desc) {
        for (const l of desc.split(/\r?\n/)) lines.push(`    ${l}`);
      } else {
        lines.push('    (sem descrição)');
      }
    }
  }
  return lines;
}

export default {
  name: 'github-check-milestones',
  description: 'Lista milestones com % de progresso e destaca o ativo',
  severity: 'warn',
  when: ['manual'],
  supports_dry_run: false, // read-only — dry-run não se aplica

  async run({ log, args }) {
    const { flags } = args;
    const showAll = !!(flags.all ?? flags.a ?? false);
    const verbose = !!(flags.verbose ?? flags.v ?? false);

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    log.info('Consultando milestones...');

    let milestones;
    try {
      milestones = await listMilestonesAsync({ state: showAll ? 'all' : 'open' });
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao consultar milestones: ${err.message}`,
        fix_hint: 'Verifique autenticação: gh auth status',
      };
    }

    if (milestones.length === 0) {
      return {
        ok: true,
        message: showAll ? 'Nenhum milestone encontrado' : 'Nenhum milestone aberto',
        details: ['Use: prismanage github sync milestone <nome> para criar um'],
      };
    }

    const active = getActiveMilestone();
    const lines = buildMilestoneLines(milestones, active, { verbose });

    const activeLabel = active
      ? `#${active.number} "${active.title}"`
      : 'nenhum ativo';

    return {
      ok: true,
      message: `${milestones.length} milestone(s) · ativo: ${activeLabel}`,
      details: lines,
    };
  },
};

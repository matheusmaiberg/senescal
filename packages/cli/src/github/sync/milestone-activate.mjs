/**
 * github/sync/milestone-activate.mjs — Ativa um milestone existente no GitHub
 *
 * Comando: prismanage github sync milestone-activate <query>
 *
 * Resolve o milestone por substring do título via resolveMilestone(),
 * seta .milestone-active.json e retorna ok com o milestone ativado.
 *
 * sync/milestone.mjs (criação) não é alterado.
 */

import { requireToken } from '../lib/github.mjs';
import {
  getActiveMilestone,
  resolveMilestone,
  setActiveMilestone,
  listMilestones,
} from '../lib/milestones.mjs';

export default {
  name: 'github-sync-milestone-activate',
  description: 'Ativa um milestone existente do GitHub em .milestone-active.json (sem query, usa o único milestone aberto)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, args } = ctx;
    const { dryRun } = args;

    const query = args.positional[0];
    const allStates = args.flags?.all === true;

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    let milestone;

    if (query) {
      // Resolver milestone pelo título (aberto por padrão)
      log.info(`Resolvendo milestone aberto: "${query}"`);
      try {
        const state = allStates ? 'all' : 'open';
        const milestones = listMilestones({ state });
        const q = query.toLowerCase();
        const found = milestones.filter(m => m.title.toLowerCase().includes(q));
        if (found.length === 0) {
          throw new Error(`Nenhum milestone ${state === 'open' ? 'aberto' : ''} encontrado para "${query}"`);
        }
        if (found.length > 1) {
          const titles = found.map(m => `#${m.number} ${m.title}`).join(', ');
          throw new Error(`Múltiplos milestones para "${query}": ${titles}`);
        }
        milestone = found[0];
      } catch (err) {
        return {
          ok: false,
          message: err.message,
          fix_hint: 'Verifique os milestones disponíveis: prismanage github check milestones',
        };
      }
    } else {
      // Sem query: usar o único milestone aberto
      log.info('Buscando milestone aberto no GitHub...');
      const open = listMilestones({ state: 'open' });
      if (open.length === 0) {
        return {
          ok: false,
          message: 'Nenhum milestone aberto no GitHub',
          fix_hint: 'Crie um milestone: prismanage github sync milestone <nome>',
        };
      }
      if (open.length > 1) {
        return {
          ok: false,
          message: `Múltiplos milestones abertos: ${open.map(m => `#${m.number} ${m.title}`).join(', ')}`,
          fix_hint: 'Especifique qual ativar: prismanage github sync milestone-activate <substring>',
        };
      }
      milestone = open[0];
    }

    log.info(`Milestone encontrado: #${milestone.number} "${milestone.title}" (${milestone.state})`);

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] Ativaria milestone #${milestone.number} "${milestone.title}"`,
        details: [
          `Milestone: #${milestone.number} — "${milestone.title}"`,
          `Estado: ${milestone.state}`,
          `Ação: setar .milestone-active.json`,
        ],
      };
    }

    // Registrar milestone previamente ativo (se houver)
    const previous = getActiveMilestone();

    // Setar milestone ativo
    setActiveMilestone(milestone.number, milestone.title);
    log.info(`Milestone ativo: #${milestone.number} "${milestone.title}"`);

    const details = [
      `Milestone: #${milestone.number} — "${milestone.title}"`,
      `Estado: ${milestone.state}`,
      `Issues abertas: ${milestone.open_issues} | fechadas: ${milestone.closed_issues}`,
      `.milestone-active.json atualizado`,
    ];

    if (previous && previous.number !== milestone.number) {
      details.push(`Substituiu: #${previous.number} "${previous.title}"`);
    }

    return {
      ok: true,
      message: `Milestone #${milestone.number} ativado`,
      milestone: {
        number: milestone.number,
        title: milestone.title,
        state: milestone.state,
        open_issues: milestone.open_issues,
        closed_issues: milestone.closed_issues,
      },
      previous_milestone: previous,
      details,
    };
  },
};

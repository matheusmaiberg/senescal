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

import { requireToken } from '../lib/graphql.mjs';
import {
  getActiveMilestone,
  resolveMilestone,
  setActiveMilestone,
} from '../lib/milestones.mjs';

export default {
  name: 'github-sync-milestone-activate',
  description: 'Ativa um milestone existente do GitHub em .milestone-active.json sem criar um novo',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, args } = ctx;
    const { dryRun } = args;

    const query = args.positional[0];
    if (!query) {
      return {
        ok: false,
        message: 'Argumento obrigatório: substring do título do milestone',
        fix_hint: 'Uso: prismanage github sync milestone-activate <query>',
      };
    }

    try {
      requireToken();
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Execute: gh auth login' };
    }

    // Resolver milestone pelo título
    log.info(`Resolvendo milestone: "${query}"`);
    let milestone;
    try {
      milestone = resolveMilestone(query);
    } catch (err) {
      return {
        ok: false,
        message: err.message,
        fix_hint: 'Verifique os milestones disponíveis: prismanage github check milestones',
      };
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

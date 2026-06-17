/**
 * github/sync/milestone-close.mjs — Fecha milestone no GitHub
 *
 * Comando: prismanage github sync milestone-close <query> [--force]
 *
 * Flags:
 *   --force  Fecha mesmo com issues abertas no milestone
 *
 * Fluxo:
 *   1. Resolve milestone por substring do título via resolveMilestone()
 *   2. Lista issues abertas no milestone via REST
 *   3. Se há issues abertas e sem --force: retorna erro com lista
 *   4. Com --force ou sem abertas: PATCH /milestones/{number} com state: "closed"
 *   5. Limpa .milestone-active.json se era o milestone ativo
 */

import { requireToken } from '../lib/graphql.mjs';
import { ghCli } from '../lib/sh.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';
import {
  resolveMilestone,
  getActiveMilestone,
  clearActiveMilestone,
} from '../lib/milestones.mjs';

export default {
  name: 'github-sync-milestone-close',
  description: 'Fecha milestone no GitHub (com verificação de issues abertas)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, args } = ctx;
    const { flags, dryRun } = args;

    const query = args.positional[0];
    if (!query) {
      return {
        ok: false,
        message: 'Argumento obrigatório: substring do título do milestone',
        fix_hint: 'Uso: prismanage github sync milestone-close <query> [--force]',
      };
    }

    const force = !!(flags.force ?? flags.f ?? false);

    try {
      requireToken();
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Execute: gh auth login' };
    }

    // Resolver milestone por substring
    log.info(`Resolvendo milestone: "${query}"`);
    let milestone;
    try {
      milestone = resolveMilestone(query);
    } catch (err) {
      return {
        ok: false,
        message: err.message,
        fix_hint: 'Use: prismanage github check milestones para listar os milestones',
      };
    }

    log.info(`Milestone encontrado: #${milestone.number} "${milestone.title}" (${milestone.state})`);

    if (milestone.state === 'closed') {
      return {
        ok: true,
        message: `Milestone #${milestone.number} já está fechado`,
        details: [`Título: ${milestone.title}`, 'Estado: closed'],
      };
    }

    // Listar issues abertas no milestone via REST
    log.info('Verificando issues abertas no milestone...');
    let openIssues = [];
    try {
      const raw = ghCli([
        'api',
        `repos/${REPO_OWNER}/${REPO_NAME}/issues`,
        '-X', 'GET',
        '-f', `milestone=${milestone.number}`,
        '-f', 'state=open',
        '-f', 'per_page=100',
      ]);
      openIssues = JSON.parse(raw);
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao listar issues do milestone: ${err.message}`,
        fix_hint: 'Verifique autenticação: gh auth status',
      };
    }

    // Bloquear se há issues abertas sem --force
    if (openIssues.length > 0 && !force) {
      const issueList = openIssues.map(i => `  #${i.number} ${i.title}`);
      return {
        ok: false,
        message: `Milestone #${milestone.number} tem ${openIssues.length} issue(s) aberta(s) — use --force para fechar mesmo assim`,
        fix_hint: 'Feche as issues ou rode com --force',
        details: issueList,
      };
    }

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      const actions = [
        `Fechar milestone #${milestone.number} "${milestone.title}"`,
      ];

      if (openIssues.length > 0) {
        actions.push(`${openIssues.length} issue(s) abertas serão ignoradas (--force):`);
        for (const i of openIssues) {
          actions.push(`  #${i.number} ${i.title}`);
        }
      } else {
        actions.push('Sem issues abertas');
      }

      const active = getActiveMilestone();
      if (active && active.number === milestone.number) {
        actions.push('Limpar .milestone-active.json (era o milestone ativo)');
      }

      return {
        ok: true,
        dry_run: true,
        message: `${actions.length} ação(ões) seriam executadas`,
        details: actions,
      };
    }

    // Fechar milestone via PATCH REST
    log.info(`Fechando milestone #${milestone.number}...`);
    try {
      ghCli([
        'api',
        `repos/${REPO_OWNER}/${REPO_NAME}/milestones/${milestone.number}`,
        '-X', 'PATCH',
        '-f', 'state=closed',
      ]);
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao fechar milestone: ${err.message}`,
        fix_hint: 'Verifique permissões: gh auth status',
      };
    }

    log.info(`Milestone #${milestone.number} fechado`);

    // Limpar .milestone-active.json se era o milestone ativo
    const active = getActiveMilestone();
    let clearedActive = false;
    if (active && active.number === milestone.number) {
      clearActiveMilestone();
      clearedActive = true;
      log.info('.milestone-active.json limpo');
    }

    const details = [
      `Milestone: #${milestone.number} — "${milestone.title}"`,
      'Estado: closed',
      openIssues.length > 0
        ? `Issues abertas ignoradas (--force): ${openIssues.length}`
        : 'Issues abertas: nenhuma',
      clearedActive
        ? '.milestone-active.json limpo'
        : '.milestone-active.json não alterado (não era o milestone ativo)',
    ];

    return {
      ok: true,
      message: `Milestone #${milestone.number} fechado`,
      details,
    };
  },
};

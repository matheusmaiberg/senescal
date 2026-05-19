/**
 * github/sync/done.mjs — Merge do PR e finalização da task
 *
 * Comando: manage github sync done <substring-do-titulo>
 *
 * Fluxo:
 *   1. Encontra PR aberto pelo título
 *   2. Faz merge (squash, delete branch)
 *   3. Checkout master + pull
 *   4. Move issue para "Done"
 */

import {
  requireToken,
  findPR,
  findIssue,
  moveToStatus,
  runSync,
} from '../lib/graphql.mjs';

import { STATUS_OPTIONS } from '../lib/config.mjs';

export default {
  name: 'github-sync-done',
  description: 'Merge do PR (squash), checkout master e move issue para Done',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const titleQuery = args.positional[0];
    if (!titleQuery) {
      return {
        ok: false,
        message: 'Argumento obrigatório: substring do título do PR',
        fix_hint: 'Uso: manage github sync done <substring-do-titulo>',
      };
    }

    try {
      requireToken();
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Execute: gh auth login' };
    }

    const repoRoot = paths.root;

    // Encontrar PR
    log.info(`Buscando PR: "${titleQuery}"`);
    let pr;
    try {
      pr = findPR(titleQuery);
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Verifique se o PR está aberto no GitHub' };
    }
    log.info(`Encontrado: PR #${pr.number} — "${pr.title}"`);

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `3 ações seriam executadas para PR #${pr.number}`,
        details: [
          `Merge PR #${pr.number} (squash, delete branch)`,
          `git checkout master && git pull`,
          `Mover issue para "Done" no projeto`,
        ],
      };
    }

    // Merge
    log.info('Fazendo merge...');
    runSync(`gh pr merge ${pr.number} --squash --delete-branch`, { cwd: repoRoot });
    log.info('Merge concluído, branch deletada');

    // Checkout master
    runSync('git checkout master', { cwd: repoRoot });
    runSync('git pull', { cwd: repoRoot });

    // Mover issue para Done
    log.info('Movendo para "Done"...');
    try {
      const issue = findIssue(titleQuery);
      moveToStatus(issue.itemId, STATUS_OPTIONS.done);
    } catch (err) {
      log.warn(`Não foi possível mover para Done: ${err.message}`);
    }

    return {
      ok: true,
      message: `PR #${pr.number} merged — task finalizada`,
      details: [
        `PR #${pr.number}: merged (squash)`,
        `Status: Done`,
        `Próximo: próxima task!`,
      ],
    };
  },
};

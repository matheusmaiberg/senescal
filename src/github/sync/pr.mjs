/**
 * github/sync/pr.mjs — Push da branch e abertura de PR
 *
 * Comando: prismanage github sync pr <substring-do-titulo>
 *
 * Fluxo:
 *   1. Encontra Issue pelo título
 *   2. Push da branch atual
 *   3. Cria PR linkado à issue
 *   4. Vincula PR ao projeto
 *   5. Move issue para "Review"
 */

import {
  requireToken,
  findIssue,
  moveToStatus,
  getCurrentBranch,
  runSync,
} from '../lib/graphql.mjs';

import { PROJECT_NUMBER, STATUS_OPTIONS } from '../lib/config.mjs';

export default {
  name: 'github-sync-pr',
  description: 'Push da branch, cria PR e move issue para Review',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const titleQuery = args.positional[0];
    if (!titleQuery) {
      return {
        ok: false,
        message: 'Argumento obrigatório: substring do título da issue',
        fix_hint: 'Uso: prismanage github sync pr <substring-do-titulo>',
      };
    }

    try {
      requireToken();
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Execute: gh auth login' };
    }

    const repoRoot = paths.root;

    // Encontrar issue
    log.info(`Buscando issue: "${titleQuery}"`);
    let issue;
    try {
      issue = findIssue(titleQuery);
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'Verifique o título no GitHub Projects' };
    }
    log.info(`Encontrada: #${issue.number} — "${issue.title}"`);

    // Verificar branch
    const branch = getCurrentBranch(repoRoot);
    if (branch === 'master' || branch === 'main') {
      return {
        ok: false,
        message: `Você está na branch "${branch}". Faça checkout na branch da feature primeiro.`,
        fix_hint: `git checkout <branch-da-feature>`,
      };
    }

    const prBody = `Closes #${issue.number}\n\nTask: ${issue.title}`;

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      return {
        ok: true,
        dry_run: true,
        message: `3 ações seriam executadas para issue #${issue.number}`,
        details: [
          `Push da branch: ${branch}`,
          `Criar PR: "${issue.title}" → master`,
          `Mover para "Review" no projeto #${PROJECT_NUMBER}`,
        ],
      };
    }

    // Push
    log.info(`Push da branch: ${branch}`);
    runSync(`git push -u origin ${branch}`, { cwd: repoRoot });

    // Criar PR
    log.info('Criando pull request...');
    const prUrl = runSync(
      `gh pr create --title "${issue.title}" --body "${prBody}" --base master`,
      { cwd: repoRoot }
    );
    log.info(`PR criado: ${prUrl}`);

    // Vincular PR ao projeto
    log.info('Vinculando PR ao projeto...');
    try {
      runSync(`gh project item-add ${PROJECT_NUMBER} --owner "@me" --url ${prUrl}`, { cwd: repoRoot });
    } catch (err) {
      log.warn(`Não foi possível vincular PR ao projeto: ${err.message}`);
    }

    // Mover para Review
    log.info('Movendo para "Review"...');
    moveToStatus(issue.itemId, STATUS_OPTIONS.review);

    return {
      ok: true,
      message: `PR aberto para #${issue.number}`,
      details: [
        `PR: ${prUrl}`,
        `Status: Review`,
        `Próximo: Aguarde aprovação, depois rode: prismanage github sync done <titulo>`,
      ],
    };
  },
};

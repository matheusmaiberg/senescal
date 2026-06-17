/**
 * github/sync/done.mjs — Merge do PR e finalização da task
 *
 * Comando: prismanage github sync done <substring-do-titulo>
 *
 * Fluxo:
 *   1. Encontra PR aberto pelo título
 *   2. Faz merge (squash, delete branch)
 *   3. Checkout master + pull
 *   4. Move issue para "Done"
 */

import { requireToken } from '../lib/auth.mjs';
import {
  findPR,
  findIssue,
  moveToStatus,
} from '../lib/github.mjs';

import { ghCli } from '../lib/sh.mjs';

import { STATUS_OPTIONS } from '../lib/config.mjs';
import { git, gitConfig } from '../../lib/git.mjs';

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
        fix_hint: 'Uso: prismanage github sync done <substring-do-titulo>',
      };
    }

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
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
          `git fetch origin master (sem mexer na working tree; ff so se em master e limpo)`,
          `Mover issue para "Done" no projeto`,
        ],
      };
    }

    // Merge
    log.info('Fazendo merge...');
    ghCli(['pr', 'merge', String(pr.number), '--squash', '--delete-branch'], { cwd: repoRoot });
    log.info('Merge concluído, branch deletada');

    // Sincroniza com o remoto SEM mexer na working tree (seguro num working dir
    // compartilhado/sujo entre agentes). Antes: `git checkout master && git pull`,
    // que troca de branch e faz merge na arvore — perigoso quando outra aba edita.
    const remote = gitConfig(ctx).remote;
    const fetched = git(['fetch', remote, 'master'], { cwd: repoRoot, allowFail: true });
    if (!fetched.ok) {
      log.warn('git fetch falhou (offline?) — pulei a sincronizacao do master');
    } else {
      const onMaster =
        git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoRoot, allowFail: true }).stdout === 'master';
      const treeClean = git(['status', '--porcelain'], { cwd: repoRoot, allowFail: true }).stdout === '';
      if (onMaster && treeClean) {
        git(['merge', '--ff-only', `${remote}/master`], { cwd: repoRoot, allowFail: true });
        log.info(`master sincronizado (fetch + ff de ${remote}/master)`);
      } else {
        log.info(`Fetch de ${remote}/master concluido. Working dir intocado (branch/arvore em uso).`);
      }
    }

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

/**
 * github/sync/push.mjs — Push da branch atual com saída estruturada
 *
 * Comando: prismanage github sync push
 *
 * Encapsula git push para que o AI use prismanage em vez de git direto,
 * garantindo output estruturado (sem ANSI) para leitura no chat.
 *
 * Comportamento:
 *   - Primeiro push (branch não existe remotamente): permite e orienta
 *   - Push subsequente: valida PR aberto (pré-push hook cuida disso)
 *   - Retorna resultado estruturado em JSON via --json
 */

import { getCurrentBranch, sh, execOnce, PUSH_TIMEOUT_MS } from '../lib/sh.mjs';
import { pushBranch } from '../lib/git-push.mjs';
import { REPO_OWNER, REPO_NAME } from '../lib/config.mjs';

export default {
  name: 'github-sync-push',
  description: 'Push da branch atual com output estruturado (use no lugar de git push)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;

    const branch = getCurrentBranch(paths.root);

    // Branches protegidas: a de integração (config; default 'master') + main/deploy.
    const integ = ctx.config?.agents?.integrationBranch ?? 'master';
    const PROTECTED = [integ, 'main', 'deploy'];
    if (PROTECTED.includes(branch)) {
      return {
        ok: false,
        message: `Push direto para '${branch}' bloqueado`,
        fix_hint: 'Trabalhe numa branch feat/* e abra um PR',
      };
    }

    // Detectar se é primeiro push (branch não existe remotamente)
    const remoteOut = sh('git', ['ls-remote', '--heads', 'origin', branch], { cwd: paths.root });
    const isFirstPush = !remoteOut;

    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] git push -u origin ${branch}`,
        details: [
          isFirstPush ? 'Primeiro push — branch ainda não existe no remoto' : 'Push subsequente — PR será validado pelo hook',
          `Branch: ${branch}`,
        ],
      };
    }

    log.info(`Push da branch: ${branch}${isFirstPush ? ' (primeiro push)' : ''}`);

    // Retry transiente + linha do remoto em destaque (git-push.mjs). Nunca lança.
    const pushed = pushBranch({ branch, cwd: paths.root, timeout: PUSH_TIMEOUT_MS }, { exec: execOnce });
    if (!pushed.ok) {
      return {
        ok: false,
        message: pushed.message,
        fix_hint: pushed.fixHint ?? (isFirstPush
          ? 'Verifique conectividade e permissões no repositório'
          : 'O hook de pre-push pode ter bloqueado — verifique se o PR está aberto'),
      };
    }

    const details = [`Branch: ${branch}`];

    if (isFirstPush) {
      details.push(
        'Primeiro push concluído',
        `Próximo: prismanage github sync pr <substring-do-titulo>`,
      );
    } else {
      // Mostrar reviews abertos após push bem-sucedido
      try {
        const reviewsRaw = sh(
          'gh',
          ['pr', 'list', '--repo', `${REPO_OWNER}/${REPO_NAME}`, '--head', branch, '--state', 'open', '--json', 'number'],
          { cwd: paths.root }
        );
        const prs = JSON.parse(reviewsRaw);
        if (prs.length) {
          details.push(`PR #${prs[0].number} atualizado`);
        }
      } catch { /* best-effort */ }
    }

    return {
      ok: true,
      message: isFirstPush
        ? `Primeiro push concluído: ${branch}`
        : `Push concluído: ${branch}`,
      details,
    };
  },
};

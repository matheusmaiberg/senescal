/**
 * setup/run/hooks — Wira (ativa) os git hooks do projeto.
 *
 * Comando: prismanage setup run hooks [--dry-run]
 *
 * Aponta o `core.hooksPath` local deste repo para `prismanage/hooks/`, onde vivem
 * os entrypoints extensionless (pre-commit, pre-push, commit-msg, post-commit)
 * que delegam para os `.cjs` correspondentes. Sem isso, o git nunca dispara os
 * hooks (a pasta padrão `.git/hooks/` só tem os *.sample).
 *
 * Idempotente: lê o valor atual primeiro; se já for `prismanage/hooks`, reporta ok
 * sem mexer. `--dry-run` apenas imprime o comando que RODARIA, sem alterar nada.
 *
 * ⚠ Efeito real: depois de wirado, TODO commit/push neste repo passa pelos hooks
 * — incluindo o pre-commit, que roda prettier + `pnpm build` (pesado; precisa das
 * deps do app instaladas). Use `git commit --no-verify` para pular em emergência.
 *
 * Nota multi-worktree: `core.hooksPath` é config local do repo, compartilhada por
 * TODAS as worktrees do mesmo `.git`. Wirar aqui ativa os hooks em todas elas.
 */

import { git } from '#lib/git';

const HOOKS_PATH = 'prismanage/hooks';
const ACTIVE_HOOKS = ['pre-commit', 'pre-push', 'commit-msg', 'post-commit'];

export default {
  name: 'setup-run-hooks',
  description: 'Wira os git hooks do projeto (core.hooksPath -> prismanage/hooks)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;
    const cwd = paths.root;
    const cmd = `git config core.hooksPath ${HOOKS_PATH}`;

    // Lê o valor atual (read-only; não altera nada).
    const current = git(['config', '--get', 'core.hooksPath'], { cwd, allowFail: true }).stdout;

    // Idempotência: já wirado → reporta ok sem tocar no config.
    if (current === HOOKS_PATH) {
      return {
        ok: true,
        dry_run: dryRun,
        message: `Hooks já wirados (core.hooksPath = ${HOOKS_PATH})`,
        details: [`hooks ativos: ${ACTIVE_HOOKS.join(', ')}`],
        steps: [],
        open_questions: [],
      };
    }

    if (dryRun) {
      log.warn('[dry-run] nada alterado. Rode sem --dry-run para wirar os hooks.');
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] rodaria: ${cmd}`,
        fix_hint: 'rode sem --dry-run para aplicar',
        details: [
          `core.hooksPath atual: ${current || '(vazio — hooks desativados)'}`,
          `core.hooksPath alvo: ${HOOKS_PATH}`,
          `ativaria: ${ACTIVE_HOOKS.join(', ')}`,
        ],
        steps: [cmd],
        open_questions: [],
      };
    }

    // Efeito real: aponta o core.hooksPath local para prismanage/hooks.
    log.info(`> ${cmd}`);
    const res = git(['config', 'core.hooksPath', HOOKS_PATH], { cwd, allowFail: true });
    if (!res.ok) {
      return {
        ok: false,
        message: 'Falha ao gravar core.hooksPath',
        fix_hint: `rode manualmente: ${cmd}`,
        details: [res.stderr || res.stdout].filter(Boolean),
        steps: [cmd],
        open_questions: [],
      };
    }

    const applied = git(['config', '--get', 'core.hooksPath'], { cwd, allowFail: true }).stdout;

    return {
      ok: true,
      dry_run: false,
      message: `Hooks wirados (core.hooksPath = ${applied})`,
      details: [
        `hooks ativos agora: ${ACTIVE_HOOKS.join(', ')}`,
        '⚠ pre-commit roda prettier + pnpm build (pesado) — use `git commit --no-verify` p/ pular',
      ],
      steps: [cmd],
      open_questions: [],
    };
  },
};

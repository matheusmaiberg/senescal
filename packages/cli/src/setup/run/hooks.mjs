/**
 * setup/run/hooks — Wira (ativa) os git hooks do projeto.
 *
 * Comando: prismanage setup run hooks [--dry-run]
 *
 * Aponta o `core.hooksPath` local deste repo para o diretório `hooks/` do
 * próprio pacote prismanage instalado (caminho absoluto, derivado de
 * import.meta.url). Isso garante que o git encontre os hooks independentemente
 * do diretório de trabalho ou de como o pacote foi instalado.
 *
 * Idempotente: lê o valor atual primeiro; se já apontar para o mesmo diretório,
 * reporta ok sem mexer. `--dry-run` imprime o caminho absoluto real e o comando
 * que RODARIA, sem alterar nada.
 *
 * ⚠ Efeito real: depois de wirado, TODO commit/push neste repo passa pelos hooks
 * — incluindo o pre-commit, que roda prettier + `pnpm build` (pesado; precisa das
 * deps do app instaladas). Use `git commit --no-verify` para pular em emergência.
 *
 * Nota multi-worktree: `core.hooksPath` é config local do repo, compartilhada por
 * TODAS as worktrees do mesmo `.git`. Wirar aqui ativa os hooks em todas elas.
 */

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { git } from '#lib/git';

// Caminho absoluto do diretório hooks/ do pacote instalado.
// __dirname equivalente em ESM: dirname(fileURLToPath(import.meta.url))
// Este arquivo está em src/setup/run/hooks.mjs
//   dirname 1: src/setup/run → dirname 2: src/setup → dirname 3: src → dirname 4: packages/cli (raiz)
const PKG_ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
const HOOKS_PATH = join(PKG_ROOT, 'hooks');

// #308: pre-merge-commit + post-merge (este já chama post-merge-ide.mjs).
// O par pré/pós-merge IDE garante que a worktree IDE (única com master
// checked-out) seja detachada antes do merge e re-attachada depois, sem o
// `sync done` precisar saber dela (DRY — lógica vive nos hooks standalone).
export const ACTIVE_HOOKS = ['pre-commit', 'pre-push', 'commit-msg', 'post-commit', 'pre-merge-commit', 'post-merge'];

export default {
  name: 'setup-run-hooks',
  description: 'Wira os git hooks do projeto (core.hooksPath -> diretório absoluto do pacote)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;
    const cwd = paths.root;
    const cmd = `git config core.hooksPath "${HOOKS_PATH}"`;

    // Valida que o diretório de hooks existe no pacote instalado — fail loud com path real.
    if (!existsSync(HOOKS_PATH)) {
      return {
        ok: false,
        message: `Diretório de hooks não encontrado: ${HOOKS_PATH}`,
        fix_hint: 'Reinstale o pacote prismanage (pnpm install) ou reporte como bug.',
        details: [`path testado: ${HOOKS_PATH}`],
        steps: [],
        open_questions: [],
      };
    }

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
          `core.hooksPath alvo (absoluto): ${HOOKS_PATH}`,
          `ativaria: ${ACTIVE_HOOKS.join(', ')}`,
        ],
        steps: [cmd],
        open_questions: [],
      };
    }

    // Efeito real: aponta o core.hooksPath local para o diretório absoluto do pacote.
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

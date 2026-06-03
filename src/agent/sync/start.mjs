/**
 * agent/sync/start.mjs — Cria um agente: branch + worktree isolada.
 *
 * Comando: manage agent sync start <nome> [--base <ref>] [--task "descrição"]
 *
 * Cada agente trabalha numa worktree própria (worktrees/<nome>) na branch
 * agent/<nome>, sem atropelar o working dir principal nem outros agentes.
 */

import { existsSync } from 'node:fs';
import {
  agentConfig,
  validateName,
  branchName,
  worktreePath,
  branchExists,
  registrySet,
  git,
} from '../lib/worktree.mjs';

export default {
  name: 'agent-sync-start',
  description: 'Cria uma branch + worktree isolada para um agente trabalhar em paralelo',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { paths, args } = ctx;
    const { dryRun, flags } = args;
    const name = args.positional[0];

    const nameErr = validateName(name);
    if (nameErr) {
      return {
        ok: false,
        message: nameErr,
        fix_hint: 'Uso: manage agent sync start <nome> [--base <ref>] [--task "descrição"]',
      };
    }

    const cfg = agentConfig(ctx);
    const branch = branchName(ctx, name);
    const wtPath = worktreePath(ctx, name);
    const base = typeof flags.base === 'string' ? flags.base : cfg.integrationBranch;
    const task = typeof flags.task === 'string' ? flags.task : '';

    if (branchExists(ctx, branch)) {
      return {
        ok: false,
        message: `Branch ${branch} já existe.`,
        fix_hint: `Use outro nome, ou veja o estado: manage agent check status ${name}`,
      };
    }
    if (existsSync(wtPath)) {
      return { ok: false, message: `Diretório já existe: ${wtPath}`, fix_hint: 'Remova-o ou use outro nome.' };
    }

    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] criaria o agente "${name}"`,
        details: [
          `Branch: ${branch} (a partir de ${base})`,
          `Worktree: ${wtPath}`,
          task ? `Tarefa: ${task}` : 'Sem descrição de tarefa',
        ],
      };
    }

    // git worktree add -b <branch> <path> <base>
    const res = git(['worktree', 'add', '-b', branch, wtPath, base], { cwd: paths.root, allowFail: true });
    if (!res.ok) {
      return {
        ok: false,
        message: `Falha ao criar worktree: ${res.stderr || res.stdout}`,
        fix_hint: `Confira se a base "${base}" existe (git rev-parse ${base}).`,
      };
    }

    registrySet(ctx, name, { base, task, branch, path: wtPath, createdAt: new Date().toISOString() });

    return {
      ok: true,
      message: `Agente "${name}" criado — branch ${branch}`,
      details: [
        `Worktree: ${wtPath}`,
        `Branch: ${branch} (base ${base})`,
        task ? `Tarefa: ${task}` : null,
        'Próximo: abra uma aba do Claude Code com cwd nessa worktree e trabalhe isolado.',
        'Acompanhe colisões com os outros agentes: manage agent check status --json',
      ].filter(Boolean),
      agent: { name, branch, path: wtPath, base, task },
    };
  },
};

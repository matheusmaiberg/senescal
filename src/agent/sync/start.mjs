/**
 * agent/sync/start.mjs — Cria um agente: branch + worktree isolada.
 *
 * Comando: prismanage agent sync start <nome> [--base <ref>] [--task "descrição"]
 *
 * Cada agente trabalha numa worktree própria (worktrees/<nome>) na branch
 * agent/<nome>, sem atropelar o working dir principal nem outros agentes.
 */

import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  agentConfig,
  validateName,
  branchName,
  worktreePath,
  branchExists,
  registrySet,
  git,
} from '../lib/worktree.mjs';
import { freshBaseRef } from '../../lib/git.mjs';
import { generateNonce, claimSession } from '../lib/session.mjs';

export default {
  name: 'agent-sync-start',
  description: 'Cria uma branch + worktree isolada para um agente trabalhar em paralelo',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { paths, args, log } = ctx;
    const { dryRun, flags } = args;
    const name = args.positional[0];

    const nameErr = validateName(name);
    if (nameErr) {
      return {
        ok: false,
        message: nameErr,
        fix_hint: 'Uso: prismanage agent sync start <nome> [--base <ref>] [--task "descrição"] [--no-sync]',
      };
    }

    const cfg = agentConfig(ctx);
    const branch = branchName(ctx, name);
    const wtPath = worktreePath(ctx, name);
    const task = typeof flags.task === 'string' ? flags.task : '';
    const noSync = flags['no-sync'] === true;
    const explicitBase = typeof flags.base === 'string' ? flags.base : null;

    if (branchExists(ctx, branch)) {
      return {
        ok: false,
        message: `Branch ${branch} já existe.`,
        fix_hint: `Use outro nome, ou veja o estado: prismanage agent check status ${name}`,
      };
    }
    if (existsSync(wtPath)) {
      return { ok: false, message: `Diretório já existe: ${wtPath}`, fix_hint: 'Remova-o ou use outro nome.' };
    }

    if (dryRun) {
      const baseLabel =
        explicitBase ?? (noSync ? cfg.integrationBranch : `origin/${cfg.integrationBranch} (apos git fetch)`);
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] criaria o agente "${name}"`,
        details: [
          `Branch: ${branch} (a partir de ${baseLabel})`,
          `Worktree: ${wtPath}`,
          task ? `Tarefa: ${task}` : 'Sem descrição de tarefa',
        ],
      };
    }

    // Base da worktree: --base explicito vence; senao, com autoSync, faz git fetch
    // e nasce de origin/<branch de integracao> (worktree fresca). --no-sync desliga.
    const base = explicitBase ?? (noSync ? cfg.integrationBranch : freshBaseRef(ctx, cfg.integrationBranch, { cwd: paths.root, log }));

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

    // .agent-owner: marca a posse da worktree com nonce único por sessão.
    // O pre-commit BLOQUEIA commits de qualquer sessão que não possua o nonce
    // em ~/.prismanage/sessions/<nonce>. Arquivo local (não commitado).
    const nonce = generateNonce();
    try {
      const ownerFile = join(wtPath, '.agent-owner');
      writeFileSync(ownerFile, JSON.stringify({ name, task, branch, nonce, createdAt: new Date().toISOString() }, null, 2), 'utf-8');
      // Exclui do tracking via .git/worktrees/<nome>/info/exclude no repo principal.
      // Em worktrees, .git é um ARQUIVO (não dir) — o exclude real fica em
      // <root>/.git/worktrees/<nome>/info/exclude.
      const excludeFile = join(paths.root, '.git', 'worktrees', name, 'info', 'exclude');
      const excludeEntry = '\n# worktree owner marker (local, nao commitar)\n.agent-owner\n';
      try {
        const existing = existsSync(excludeFile) ? readFileSync(excludeFile, 'utf-8') : '';
        if (!existing.includes('.agent-owner')) writeFileSync(excludeFile, existing + excludeEntry, 'utf-8');
      } catch { /* best-effort */ }
      // Registra o nonce no disco da máquina criadora (~/.prismanage/sessions/<nonce>)
      claimSession(nonce);
    } catch { /* best-effort — não impede a criação da worktree */ }

    return {
      ok: true,
      message: `Agente "${name}" criado — branch ${branch}`,
      details: [
        `Worktree: ${wtPath}`,
        `Branch: ${branch} (base ${base})`,
        task ? `Tarefa: ${task}` : null,
        'Próximo: abra uma aba do Claude Code com cwd nessa worktree e trabalhe isolado.',
        'Acompanhe colisões com os outros agentes: prismanage agent check status --json',
      ].filter(Boolean),
      agent: { name, branch, path: wtPath, base, task },
    };
  },
};

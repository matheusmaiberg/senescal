/**
 * agent/sync/detach.mjs — Coloca o working dir PRINCIPAL em detached HEAD no
 * topo da branch de integração (master), liberando o ref para que os merges de
 * agente avancem SEMPRE (sem o caminho 'pending').
 *
 * Comando: prismanage agent sync detach [--dry-run]
 *
 * Modelo "master fixo": nenhuma working tree segura `master` como branch
 * checked-out. O dir principal vira uma superfície de build/inspeção detached;
 * todo trabalho acontece em worktrees de agente (`agent sync start`). Re-rodar
 * após um merge re-detacha no novo topo de master (refresh da árvore principal).
 *
 * Recusa em árvore suja (não clobbera trabalho não commitado). Só roda no dir
 * principal — numa worktree isolada o agente é dono da sua própria branch.
 *
 * severity: 'error'  ·  when: ['manual']
 */

import path from 'node:path';
import { git, isDirty, detachAtRef } from '#lib/git';
import { agentConfig, listWorktrees } from '../lib/worktree.mjs';

const sameDir = (a, b) => path.resolve(a) === path.resolve(b);

export default {
  name: 'agent-sync-detach',
  description:
    'Detacha o dir principal no topo de master (libera o ref p/ merges sempre-ff; re-rode p/ refresh após merges)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const root = ctx.paths.root;
    const { dryRun } = ctx.args;
    const intb = agentConfig(ctx).integrationBranch;

    // Só faz sentido no working dir PRINCIPAL (1a entrada do worktree list).
    const wts = listWorktrees(ctx);
    const isMain = wts.length > 0 && sameDir(wts[0].path, root);
    if (!isMain) {
      return {
        ok: false,
        message: 'agent sync detach só roda no working dir principal (você está numa worktree isolada).',
        fix_hint: `Rode na aba principal (cwd = ${root}).`,
      };
    }

    // O ref de integração precisa existir localmente.
    const hasInt = git(['show-ref', '--verify', '--quiet', `refs/heads/${intb}`], { cwd: root, allowFail: true }).ok;
    if (!hasInt) {
      return {
        ok: false,
        message: `Branch de integração "${intb}" não existe localmente.`,
        fix_hint: `git fetch origin ${intb}:${intb}`,
      };
    }

    const head = git(['rev-parse', 'HEAD'], { cwd: root, allowFail: true }).stdout || null;
    const intSha = git(['rev-parse', intb], { cwd: root, allowFail: true }).stdout || null;
    // symbolic-ref falha (status != 0) quando HEAD está detached.
    const alreadyDetached = !git(['symbolic-ref', '-q', 'HEAD'], { cwd: root, allowFail: true }).ok;

    // Já detached exatamente no topo de master → no-op idempotente.
    if (alreadyDetached && head && head === intSha) {
      return {
        ok: true,
        message: `Dir principal já está detached no topo de ${intb} (${intSha.slice(0, 8)}).`,
        details: [`${intb} livre — merges de agente avançam sem 'pending'.`],
        sha: intSha,
        changed: false,
      };
    }

    // Árvore suja → recusa (não arrisca clobberar trabalho não commitado).
    const dirt = isDirty(root, { ignoreEol: true });
    if (dirt.dirty) {
      return {
        ok: false,
        message: `Árvore suja (${dirt.staged}s/${dirt.modified}m/${dirt.untracked}u) — não vou detachar e arriscar perder trabalho.`,
        fix_hint: 'Mova o trabalho para uma worktree de agente (prismanage agent sync start) e rode de novo.',
      };
    }

    if (dryRun) {
      return {
        ok: true,
        dry_run: true,
        message: `[dry-run] Detacharia o dir principal no topo de ${intb} (${intSha?.slice(0, 8)}).`,
        details: [
          alreadyDetached
            ? `Atualmente detached em ${head?.slice(0, 8)} (atrás de ${intb}).`
            : `Atualmente na branch ${intb} (checked-out — segurando o ref).`,
          `${intb} ficaria livre para os merges de agente avançarem sem 'pending'.`,
        ],
        changed: false,
      };
    }

    // Detacha no topo do ref de integração (avança a árvore se estava atrás).
    // Dança compartilhada com o pós-merge de `sync done` — dono único em lib/git.mjs.
    const co = detachAtRef(root, intb);
    if (!co.ok) {
      return {
        ok: false,
        message: `Falha ao detachar: ${co.stderr || 'erro git'}`,
        fix_hint: 'Verifique o estado do repositório manualmente (git status).',
      };
    }

    return {
      ok: true,
      message: `Dir principal detached no topo de ${intb} (${intSha?.slice(0, 8)}) — ref livre p/ merges sempre-ff.`,
      details: [
        `Modelo master-fixo: nenhuma worktree segura ${intb}; todo trabalho em worktrees de agente.`,
        `Após um merge de agente, re-rode "prismanage agent sync detach" para atualizar esta árvore.`,
      ],
      sha: intSha,
      changed: true,
    };
  },
};

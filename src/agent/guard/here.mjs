#!/usr/bin/env node
/**
 * agent/guard/here.mjs — Guarda local anti-colisao multi-sessao.
 *
 * Comando: prismanage agent guard here [--fast] [--json]
 *
 * Inspeciona o diretorio de trabalho atual (principal ou worktree isolada) e
 * reporta risco de colisao. Compativel com uso manual, com skill do Kimi e com
 * os hooks do Claude Code (que continuam usando agent/check/session).
 *
 * Diferenca de agent/check/session: este comando foca no working dir ATUAL,
 * mostrando de forma compacta se e seguro executar comandos de sync/reescrita.
 */

import nodePath from 'node:path';
import { git, gitConfig, isDirty, behindCount } from '#lib/git';
import { agentConfig, listWorktrees } from '../lib/worktree.mjs';

const PROTECTED = ['master', 'main', 'deploy'];

export default {
  name: 'agent-guard-here',
  description: 'Guarda local: verifica se o working dir atual e seguro para sync/reescrita',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const fast = !!ctx.args.flags.fast;
    const cfg = agentConfig(ctx);
    const root = ctx.paths.root;

    // Sem repo git -> nada a checar.
    const inside = git(['rev-parse', '--is-inside-work-tree'], { cwd: root, allowFail: true });
    if (!inside.ok || inside.stdout !== 'true') {
      return {
        ok: true,
        message: 'Nao e um repositorio git — sem guarda necessaria',
        details: [`path: ${root}`],
        signals: { isMain: null, dirty: false, behind: 0, onProtected: false },
        fix_hint: null,
      };
    }

    // Identifica worktree atual.
    const wts = listWorktrees(ctx);
    const current = wts.find((w) => nodePath.resolve(w.path) === nodePath.resolve(root));
    const isMain = current ? wts.indexOf(current) === 0 : false;
    const worktreeLabel = isMain ? 'principal' : current ? 'isolada' : 'desconhecida';

    // Branch atual.
    const branchRes = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, allowFail: true });
    const branch = branchRes.ok && branchRes.stdout ? branchRes.stdout : 'HEAD';

    // Status.
    const dirt = isDirty(root);
    const remote = gitConfig(ctx).remote;
    const behind = behindCount(cfg.integrationBranch, { cwd: root, remote, fetch: !fast });
    const onProtected = PROTECTED.includes(branch);

    // Risco: so no working dir principal sujo/atras/branch protegida.
    const risk = isMain && (onProtected || dirt.dirty || behind > 0);

    const details = [
      `worktree: ${worktreeLabel} (${root})`,
      `branch: ${branch}${onProtected ? ' (protegida)' : ''}`,
      `sujo: ${dirt.dirty ? `sim (${dirt.staged}s/${dirt.modified}m/${dirt.untracked}u)` : 'nao'}`,
      `atras de ${cfg.integrationBranch}: ${behind}${fast ? ' (sem fetch)' : ''}`,
    ];

    if (!risk) {
      return {
        ok: true,
        message: `Guarda ${worktreeLabel}: sem risco de colisao`,
        details,
        signals: { isMain, dirty: dirt.dirty, behind, onProtected, branch },
        fix_hint: null,
      };
    }

    const reasons = [];
    if (onProtected) reasons.push(`branch protegida (${branch})`);
    if (dirt.dirty) reasons.push(`arvore suja (${dirt.count} arquivo(s))`);
    if (behind > 0) reasons.push(`${behind} commit(s) atras de ${cfg.integrationBranch}`);

    return {
      ok: false,
      message: `Guarda principal: risco de colisao — ${reasons.join(', ')}`,
      details,
      signals: { isMain, dirty: dirt.dirty, behind, onProtected, branch },
      fix_hint:
        'Trabalhe numa worktree isolada: prismanage agent sync start <nome> (1 sessao por working dir).',
    };
  },
};

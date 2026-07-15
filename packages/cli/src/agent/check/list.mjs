/**
 * agent/check/list.mjs — Lista os agentes ativos e seu estado.
 *
 * Comando: prismanage agent check list [--json]
 */

import { listSessions, worktreeStatus, aheadBehind, lastCommit, agentConfig, reconcileGc } from '../lib/worktree.mjs';
import { KIND } from '../lib/worktrees.mjs';

export default {
  name: 'agent-check-list',
  description: 'Lista os agentes ativos (worktrees + branches) e seu estado (sujo, ahead/behind, órfão)',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const cfg = agentConfig(ctx);

    // Radar unificado (RAD-003): agentes prismanage + sessões do Claude Code,
    // ambos do helper único listSessions. `source` distingue as duas famílias.
    const agents = listSessions(ctx).map((a) => {
      const st = worktreeStatus(ctx, a.path);
      // ahead/behind só faz sentido com branch de agente e base reais.
      const canDiff = !a.orphan && a.branch && a.base;
      const ab = canDiff ? aheadBehind(ctx, a.branch, a.base) : { ahead: 0, behind: 0 };
      return {
        ...a,
        ahead: ab.ahead,
        behind: ab.behind,
        dirty: !st.clean,
        staged: st.staged,
        modified: st.modified,
        untracked: st.untracked,
        lastCommit: canDiff ? lastCommit(ctx, a.branch) : '',
      };
    });

    // GC: reconcilia registro + `git worktree list` + diretórios em worktrees/
    // e .claude/worktrees/ — surfaceia resíduo que o radar não trata como sessão
    // (dirs vazios/dangling, registro fantasma). Ver src/agent/lib/worktrees.mjs.
    // ACTIVE e CLAUDE_SESSION são sessões vivas (já no array `agents`), não debris.
    const { items: gcItems, summary: gcSummary } = reconcileGc(ctx);
    const debris = gcItems.filter((i) => i.kind !== KIND.ACTIVE && i.kind !== KIND.CLAUDE_SESSION);

    if (agents.length === 0 && debris.length === 0) {
      return {
        ok: true,
        message: 'Nenhum agente ativo.',
        details: ['Crie um: prismanage agent sync start <nome>'],
        agents: [],
        gc: { items: gcItems, summary: gcSummary },
      };
    }

    const details = agents.map((a) => {
      const tags = [];
      if (a.source === 'claude-code') tags.push('claude-code');
      if (a.orphan) tags.push('ÓRFÃO');
      if (a.dirty) tags.push(`sujo(${a.staged}s/${a.modified}m/${a.untracked}u)`);
      if (a.ahead) tags.push(`↑${a.ahead}`);
      if (a.behind) tags.push(`↓${a.behind}`);
      const tag = tags.length ? ` [${tags.join(' ')}]` : '';
      const task = a.task ? ` — ${a.task}` : '';
      return `${a.name}${tag}${task}  (${a.branch ?? 'detached'})`;
    });

    if (debris.length) {
      if (details.length) details.push('');
      details.push(`⚠ ${debris.length} item(ns) de limpeza encontrado(s) (fora do registro/git worktree list):`);
      for (const d of debris) {
        details.push(`  [${d.kind}] ${d.name}${d.path ? ` — ${d.path}` : ''}: ${d.reason}`);
      }
      details.push('Veja: prismanage agent sync prune --dry-run');
    }

    const message = agents.length
      ? `${agents.length} agente(s) ativo(s) — integração: ${cfg.integrationBranch}${debris.length ? ` · ${debris.length} órfão(s)` : ''}`
      : `Nenhum agente ativo — ${debris.length} item(ns) de limpeza encontrado(s)`;

    return {
      ok: true,
      message,
      details,
      agents,
      gc: { items: gcItems, summary: gcSummary },
    };
  },
};

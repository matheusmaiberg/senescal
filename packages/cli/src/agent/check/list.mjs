/**
 * agent/check/list.mjs — Lista os agentes ativos e seu estado.
 *
 * Comando: prismanage agent check list [--json]
 */

import { listAgents, worktreeStatus, aheadBehind, lastCommit, agentConfig, reconcileGc } from '../lib/worktree.mjs';
import { KIND } from '../lib/worktrees.mjs';

export default {
  name: 'agent-check-list',
  description: 'Lista os agentes ativos (worktrees + branches) e seu estado (sujo, ahead/behind, órfão)',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const cfg = agentConfig(ctx);

    const agents = listAgents(ctx).map((a) => {
      const st = worktreeStatus(ctx, a.path);
      const ab = a.orphan ? { ahead: 0, behind: 0 } : aheadBehind(ctx, a.branch, a.base);
      return {
        ...a,
        ahead: ab.ahead,
        behind: ab.behind,
        dirty: !st.clean,
        staged: st.staged,
        modified: st.modified,
        untracked: st.untracked,
        lastCommit: a.orphan ? '' : lastCommit(ctx, a.branch),
      };
    });

    // GC: reconcilia registro + `git worktree list` + diretórios em worktrees/
    // e .claude/worktrees/ — surfaceia resíduo que `listAgents()` sozinho nunca
    // vê (dirs vazios/dangling, worktrees ad hoc fora da convenção agent/*,
    // registro fantasma). Ver src/agent/lib/worktrees.mjs para o porquê.
    const { items: gcItems, summary: gcSummary } = reconcileGc(ctx);
    const debris = gcItems.filter((i) => i.kind !== KIND.ACTIVE);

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
      if (a.orphan) tags.push('ÓRFÃO');
      if (a.dirty) tags.push(`sujo(${a.staged}s/${a.modified}m/${a.untracked}u)`);
      if (a.ahead) tags.push(`↑${a.ahead}`);
      if (a.behind) tags.push(`↓${a.behind}`);
      const tag = tags.length ? ` [${tags.join(' ')}]` : '';
      const task = a.task ? ` — ${a.task}` : '';
      return `${a.name}${tag}${task}  (${a.branch})`;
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

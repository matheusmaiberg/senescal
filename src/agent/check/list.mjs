/**
 * agent/check/list.mjs — Lista os agentes ativos e seu estado.
 *
 * Comando: prismanage agent check list [--json]
 */

import { listAgents, worktreeStatus, aheadBehind, lastCommit, agentConfig } from '../lib/worktree.mjs';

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

    if (agents.length === 0) {
      return {
        ok: true,
        message: 'Nenhum agente ativo.',
        details: ['Crie um: prismanage agent sync start <nome>'],
        agents: [],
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

    return {
      ok: true,
      message: `${agents.length} agente(s) ativo(s) — integração: ${cfg.integrationBranch}`,
      details,
      agents,
    };
  },
};

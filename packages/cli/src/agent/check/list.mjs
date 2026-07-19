/**
 * agent/check/list.mjs — Lista os agentes ativos e seu estado.
 *
 * Comando: prismanage agent check list [--json]
 *
 * TG-06 (agent-comms/f1, issue #173): além do radar de worktrees (sujo,
 * ahead/behind, órfão), mergeia os assignments do AssignmentResolver
 * (persona assumida, issue ativa, heartbeat/atividade de mailbox — ver
 * ../lib/resolver.mjs) e detecta COLISÃO DE NOME: 2+ sessões afirmando a
 * mesma persona (AC-016). Quando há colisão, marca qual das sessões está
 * "ativa" (sinal de atividade mais recente — AC-017); as demais entram como
 * `collision: true` no detalhe.
 */

import { listSessions, worktreeStatus, aheadBehind, lastCommit, agentConfig, reconcileGc } from '../lib/worktree.mjs';
import { KIND } from '../lib/worktrees.mjs';
import { resolveAssignments, detectPersonaCollisions } from '../lib/resolver.mjs';

export default {
  name: 'agent-check-list',
  description: 'Lista os agentes ativos (worktrees + branches) e seu estado (sujo, ahead/behind, órfão, persona, colisões)',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const cfg = agentConfig(ctx);

    // Assignments (TG-03: persona/issue/heartbeat, derivados em runtime — nunca
    // cacheados) casados por id de sessão (agent/<n> | claude/<n>).
    const assignments = resolveAssignments(ctx);
    const assignmentById = new Map(assignments.map((a) => [a.id, a]));

    // Colisão de nome (AC-016/AC-017): 2+ sessões com a mesma persona.
    const collisions = detectPersonaCollisions(assignments);
    const activeIdByRole = new Map(collisions.map((c) => [c.role, c.active.id]));

    // Radar unificado (RAD-003): agentes prismanage + sessões do Claude Code,
    // ambos do helper único listSessions. `source` distingue as duas famílias.
    const agents = listSessions(ctx).map((a) => {
      const st = worktreeStatus(ctx, a.path);
      // ahead/behind só faz sentido com branch de agente e base reais.
      const canDiff = !a.orphan && a.branch && a.base;
      const ab = canDiff ? aheadBehind(ctx, a.branch, a.base) : { ahead: 0, behind: 0 };
      const assignment = assignmentById.get(a.id) ?? null;
      const role = assignment?.role ?? null;
      return {
        ...a,
        ahead: ab.ahead,
        behind: ab.behind,
        dirty: !st.clean,
        staged: st.staged,
        modified: st.modified,
        untracked: st.untracked,
        lastCommit: canDiff ? lastCommit(ctx, a.branch) : '',
        role,
        persona: assignment?.persona ?? null,
        active_issue: assignment?.active_issue ?? null,
        last_heartbeat: assignment?.last_heartbeat ?? null,
        mailbox_last_activity: assignment?.mailbox_last_activity ?? null,
        // true quando este papel tem 2+ sessões E esta NÃO é a marcada ativa.
        collision: !!(role && activeIdByRole.has(role) && activeIdByRole.get(role) !== a.id),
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
      if (a.collision) tags.push(`COLISÃO DE PERSONA: ${a.role}`);
      const tag = tags.length ? ` [${tags.join(' ')}]` : '';
      const task = a.task ? ` — ${a.task}` : '';
      const personaLabel = a.persona?.name ? ` · persona: ${a.persona.name}${a.persona.title ? ` (${a.persona.title})` : ''}` : '';
      return `${a.name}${tag}${task}${personaLabel}  (${a.branch ?? 'detached'})`;
    });

    if (collisions.length) {
      details.push('');
      details.push(`⚠ ${collisions.length} colisão(ões) de persona (2+ sessões com o mesmo papel):`);
      for (const c of collisions) {
        const others = c.sessions.filter((s) => s.id !== c.active.id).map((s) => s.id);
        details.push(`  ${c.role}: ativa = ${c.active.id}; também assumido por: ${others.join(', ')}`);
      }
    }

    if (debris.length) {
      if (details.length) details.push('');
      details.push(`⚠ ${debris.length} item(ns) de limpeza encontrado(s) (fora do registro/git worktree list):`);
      for (const d of debris) {
        details.push(`  [${d.kind}] ${d.name}${d.path ? ` — ${d.path}` : ''}: ${d.reason}`);
      }
      details.push('Veja: prismanage agent sync prune --dry-run');
    }

    const message = agents.length
      ? `${agents.length} agente(s) ativo(s) — integração: ${cfg.integrationBranch}${debris.length ? ` · ${debris.length} órfão(s)` : ''}${collisions.length ? ` · ${collisions.length} colisão(ões) de persona` : ''}`
      : `Nenhum agente ativo — ${debris.length} item(ns) de limpeza encontrado(s)`;

    return {
      ok: true,
      message,
      details,
      agents,
      collisions,
      gc: { items: gcItems, summary: gcSummary },
    };
  },
};

/**
 * agent/check/roster.mjs — Lista os papéis conhecidos (com ou sem persona),
 * com suporte a filtro por `group`.
 *
 * Comando: prismanage agent check roster [--role-group <grupo>] [--json]
 *
 * Usado por workflows para descobrir DINAMICAMENTE quais papéis de
 * implementação/revisão existem, sem hardcodar quantidade/nomes no script —
 * o gate central de backward-compat: se `agents.personas` está vazio, nenhum
 * papel tem `group`, e `roster --role-group implementor` retorna [] (a
 * workflow trata isso como "sem split configurado, use o papel legado único").
 */

import { resolvePersonas, resolveActors, renderActor } from '../../github/lib/github.mjs';
import { ROSTER, getRosterEntry } from '#lib/roster';

export default {
  name: 'agent-check-roster',
  description: 'Lista papéis configurados (persona ou ator genérico), opcionalmente filtrado por group',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const roleGroup = ctx.args.flags?.['role-group'];
    const personas = resolvePersonas();
    const actors = resolveActors();
    const allRoles = new Set([...Object.keys(personas), ...Object.keys(actors), ...Object.keys(ROSTER)]);

    let roster = [...allRoles].map((role) => {
      const persona = personas[role];
      let actorLabel = null;
      try {
        actorLabel = renderActor(role);
      } catch {
        // papel só-persona, sem entrada correspondente em ACTORS/journal.actors
      }
      return {
        role,
        group: persona?.group ?? null,
        has_persona: !!persona,
        name: persona?.name ?? null,
        title: persona?.title ?? null,
        color: getRosterEntry(role)?.color ?? null,
        claude_agent: persona?.claudeAgent ?? getRosterEntry(role)?.claudeAgent ?? role,
        actor_label: actorLabel,
      };
    });

    if (roleGroup) {
      roster = roster.filter((r) => r.group === roleGroup);
    }

    return {
      ok: true,
      message: `${roster.length} papel(is)${roleGroup ? ` no grupo "${roleGroup}"` : ''}`,
      details: roster.map((r) => {
        const noPersonaTag = r.actor_label ? `(sem persona — ${r.actor_label})` : '(sem persona)';
        return `${r.role}${r.group ? ` [${r.group}]` : ''}: ${r.has_persona ? r.name : noPersonaTag}${r.color ? ` · ${r.color}` : ''}`;
      }),
      roster,
    };
  },
};

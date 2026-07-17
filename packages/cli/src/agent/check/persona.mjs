/**
 * agent/check/persona.mjs — Lê os dados de uma persona configurada para um papel
 * (ou o fallback genérico via renderActor, quando não há persona).
 *
 * Comando: prismanage agent check persona <role> [--json]
 *
 * Usado pelas workflows do Claude Code (e pelos próprios subagentes, via Bash)
 * para montar prompts com voz própria em runtime, sem hardcodar nomes/vozes
 * no núcleo do CLI — a fonte de verdade é sempre agents.personas no
 * manage.config.json do projeto consumidor.
 */

import { resolvePersonas, renderActor } from '../../github/lib/github.mjs';
import { getRosterEntry } from '#lib/roster';

export default {
  name: 'agent-check-persona',
  description: 'Retorna nome/cargo/voz/github_login/email de uma persona configurada; fallback = ator genérico',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const role = ctx.args.positional?.[0];
    if (!role) {
      return {
        ok: false,
        message: 'Argumento obrigatório: <role>',
        fix_hint: 'Uso: prismanage agent check persona <role>',
      };
    }

    const personas = resolvePersonas();
    const persona = personas[role];

    if (!persona) {
      let actorLabel;
      try {
        actorLabel = renderActor(role);
      } catch (err) {
        return {
          ok: false,
          message: err.message,
          fix_hint: 'O papel precisa existir em ACTORS (default) ou journal.actors (override no manage.config.json).',
        };
      }
      return {
        ok: true,
        message: `Papel "${role}" sem persona configurada — usando ator genérico: ${actorLabel}`,
        role,
        has_persona: false,
        actor_label: actorLabel,
        color: getRosterEntry(role)?.color ?? null,
        claude_agent: getRosterEntry(role)?.claudeAgent ?? role,
        persona: null,
      };
    }

    return {
      ok: true,
      message: `Persona "${persona.name}" (${role})`,
      role,
      has_persona: true,
      color: getRosterEntry(role)?.color ?? null,
      claude_agent: persona.claudeAgent ?? getRosterEntry(role)?.claudeAgent ?? role,
      persona: {
        name: persona.name,
        title: persona.title ?? null,
        voice: persona.voice ?? null,
        github_login: persona.githubLogin ?? null,
        email: persona.email ?? null,
      },
    };
  },
};

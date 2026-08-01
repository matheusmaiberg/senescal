/**
 * agent/sync/session.mjs — Registro/remoção de sessões no registry de personas.
 *
 * TG-16/TG-17 (spec agent-comms, D-06): os hooks SessionStart/Stop do Claude
 * Code chamam este plugin para (a) registrar a sessão e receber a persona
 * atribuída por round-robin, e (b) remover a sessão ao encerrar (libera a
 * persona). O estado vive em `.prismanage/sessions.json` (gitignored) na
 * worktree PRINCIPAL — um repo, um registry (D-02).
 *
 * Comandos:
 *   prismanage agent sync session register <session-id> [--provider <id>] [--worktree <path>] [--json]
 *   prismanage agent sync session remove   <session-id> [--json]
 *   prismanage agent sync session list     [--json]
 *
 * Fail-open por design: consumido por hooks — sem persona livre ou sem
 * personas configuradas devolve ok com persona null (o hook degrada mudo),
 * nunca trava a sessão.
 *
 * severity: 'info'  ·  when: ['manual']
 */

import { mainWorktreePath } from '../lib/worktree.mjs';
import { createSessionRegistry, detectProvider } from '../lib/session-registry.mjs';
import { resolveProviders } from '../../lib/providers.mjs';

const USAGE = [
  'prismanage agent sync session register <session-id> [--provider <id>] [--worktree <path>] [--json]',
  'prismanage agent sync session remove <session-id> [--json]',
  'prismanage agent sync session list [--json]',
];

export default {
  name: 'agent-sync-session',
  description:
    'Registra/remove sessões no registry de personas (.prismanage/sessions.json) com round-robin automático',
  severity: 'info',
  when: ['manual'],
  usage: USAGE,

  async run(ctx) {
    const [verb, sessionId] = ctx.args.positional;
    const registry = createSessionRegistry(mainWorktreePath(ctx), ctx.config);

    if (verb === 'list') {
      const sessions = registry.list();
      return {
        ok: true,
        message: sessions.length
          ? `${sessions.length} sessão(ões) ativa(s) no registry`
          : 'Nenhuma sessão ativa no registry',
        details: sessions.map(
          (s) => `${s.persona_name} (${s.persona}) · provider=${s.provider} · id=${s.id.slice(0, 8)}…`,
        ),
        sessions,
        fix_hint: null,
        open_questions: [],
      };
    }

    if (verb !== 'register' && verb !== 'remove') {
      return {
        ok: false,
        message: 'Uso: agent sync session <register|remove|list> [<session-id>]',
        fix_hint: USAGE.join('\n'),
        open_questions: [],
      };
    }

    if (!sessionId) {
      return {
        ok: false,
        message: `Argumento obrigatório: <session-id> (agent sync session ${verb} <session-id>)`,
        fix_hint: USAGE.join('\n'),
        open_questions: [],
      };
    }

    if (verb === 'remove') {
      const removed = registry.remove(sessionId);
      return {
        ok: true,
        message: removed
          ? `Sessão ${sessionId.slice(0, 8)}… removida do registry (persona liberada)`
          : `Sessão ${sessionId.slice(0, 8)}… não estava no registry (nada a remover)`,
        removed,
        fix_hint: null,
        open_questions: [],
      };
    }

    // register
    const provider =
      typeof ctx.args.flags.provider === 'string' && ctx.args.flags.provider
        ? ctx.args.flags.provider
        : detectProvider(ctx.env, resolveProviders(ctx.config));
    const worktreePath =
      typeof ctx.args.flags.worktree === 'string' && ctx.args.flags.worktree
        ? ctx.args.flags.worktree
        : ctx.paths.root;

    const { session, persona, reused } = registry.register(sessionId, { provider, worktreePath });

    if (!persona) {
      // Fail-open: sem persona livre (ou agents.personas vazio) não é erro de
      // hook — a sessão segue sem identidade e o humano decide.
      return {
        ok: true,
        message:
          'Nenhuma persona livre em agents.personas — sessão NÃO registrada (siga sem identidade)',
        session: null,
        persona: null,
        provider,
        fix_hint:
          'Adicione personas em agents.personas no .prismanage/config.json ou encerre sessões antigas (agent sync session list).',
        open_questions: [],
      };
    }

    return {
      ok: true,
      message: `${reused ? 'Sessão já registrada' : 'Sessão registrada'}: ${persona.name} (${persona.role}) · provider=${provider}`,
      session,
      persona,
      provider,
      reused,
      fix_hint: null,
      open_questions: [],
    };
  },
};

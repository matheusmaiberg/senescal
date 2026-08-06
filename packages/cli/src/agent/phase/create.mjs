/**
 * agent/phase/create.mjs — Fase 3: criar issue/playbook.
 *
 * Comando: prismanage agent phase create
 *
 * Avança a fase de context → create.
 * O orquestrador então usa `prismanage github make issue` normalmente,
 * mas o registry sabe que estamos na fase de criação.
 */

import { getSessionPhase, setSessionPhase, PHASES, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-create',
  description: 'Fase 3 — criar issue/playbook (avança de context → create)',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);

    if (!currentPhase) {
      return {
        ok: false,
        message: 'Nenhuma fase ativa',
        details: [
          'Use `prismanage agent phase discover` para iniciar',
          'Depois `prismanage agent phase context` para gathering contexto',
        ],
        fix_hint: 'Siga a ordem: discover → context → create',
      };
    }

    if (currentPhase === 'create' || PHASES.indexOf(currentPhase) > PHASES.indexOf('create')) {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) já passou de create`,
        details: ['O create só pode ser executado após context'],
        fix_hint: 'Use `prismanage agent phase current` para verificar o estado',
      };
    }

    if (currentPhase !== 'context') {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) não é context`,
        details: [
          'O create requer contexto gathering',
          'Use `prismanage agent phase context` primeiro',
        ],
        fix_hint: 'Complete o context antes de criar a issue',
      };
    }

    setSessionPhase(sessionId, 'create');
    const idx = PHASES.indexOf('create');
    const total = PHASES.length;

    return {
      ok: true,
      message: `Fase: create (${idx + 1}/${total})`,
      details: [
        'Agora crie a issue com: prismanage github make issue --title "..." --body "..."',
        `Próximo comando sugerido: ${suggestNextCommand('create')}`,
      ],
    };
  },
};

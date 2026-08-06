/**
 * agent/phase/start.mjs — Fase 5: iniciar implementação.
 *
 * Comando: prismanage agent phase start
 *
 * Inicia a fase de implementação (delegar ao implementador).
 * Avança a fase de validate → start.
 */

import { getSessionPhase, setSessionPhase, PHASES, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-start',
  description: 'Fase 5 — iniciar implementação (delegar ao implementador)',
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
          'Complete as fases: discover → context → create → validate',
        ],
        fix_hint: 'Siga a ordem: discover → context → create → validate → start',
      };
    }

    if (currentPhase === 'start' || PHASES.indexOf(currentPhase) > PHASES.indexOf('start')) {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) já passou de start`,
        details: ['O start só pode ser executado após validate'],
        fix_hint: 'Use `prismanage agent phase current` para verificar o estado',
      };
    }

    if (currentPhase !== 'validate') {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) não é validate`,
        details: [
          'O start requer gates validados',
          'Use `prismanage agent phase validate` primeiro',
        ],
        fix_hint: 'Valide os gates antes de iniciar a implementação',
      };
    }

    setSessionPhase(sessionId, 'start');
    const idx = PHASES.indexOf('start');
    const total = PHASES.length;

    return {
      ok: true,
      message: `Fase: start (${idx + 1}/${total})`,
      details: [
        'Agora delegue ao implementador:',
        '  Agent(github-implementor) com "#N + papel (implementor) + task + branch"',
        '  O subagente auto-carrega contexto via: prismanage github check packet #N --role implementor',
        `Próximo comando sugerido: ${suggestNextCommand('start')}`,
      ],
    };
  },
};

/**
 * agent/phase/implement.mjs — Fase 6: implementação em andamento.
 *
 * Comando: prismanage agent phase implement
 *
 * Marca que a implementação está em andamento (delegada ao implementador).
 * Avança a fase de start → implement.
 */

import { getSessionPhase, setSessionPhase, PHASES, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-implement',
  description: 'Fase 6 — implementação em andamento (delegada ao implementador)',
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
          'Complete as fases: discover → context → create → validate → start',
        ],
        fix_hint: 'Siga a ordem antes de implementar',
      };
    }

    if (currentPhase === 'implement' || PHASES.indexOf(currentPhase) > PHASES.indexOf('implement')) {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) já passou de implement`,
        details: ['O implement só pode ser executado após start'],
        fix_hint: 'Use `prismanage agent phase current` para verificar o estado',
      };
    }

    if (currentPhase !== 'start') {
      return {
        ok: false,
        message: `Fase atual (${currentPhase}) não é start`,
        details: [
          'O implement requer que a implementação tenha sido iniciada',
          'Use `prismanage agent phase start` primeiro',
        ],
        fix_hint: 'Inicie a implementação antes de marcar como em andamento',
      };
    }

    setSessionPhase(sessionId, 'implement');
    const idx = PHASES.indexOf('implement');
    const total = PHASES.length;

    return {
      ok: true,
      message: `Fase: implement (${idx + 1}/${total})`,
      details: [
        'Implementação em andamento. O implementador está codificando.',
        'Quando terminar, avance para gates:',
        '  prismanage agent phase next',
        `Próximo comando sugerido: ${suggestNextCommand('implement')}`,
      ],
    };
  },
};

/**
 * agent/phase/next.mjs — Meta-comando: avança para próxima fase.
 *
 * Comando: prismanage agent phase next
 */

import { getSessionPhase, getNextPhase, setSessionPhase, isValidPhase, PHASES, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-next',
  description: 'Avança para a próxima fase no registry e sugere o próximo comando',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const phase = getSessionPhase(sessionId);

    if (!phase) {
      return {
        ok: true,
        message: 'Nenhuma fase ativa',
        details: ['Use `prismanage agent phase discover` para iniciar'],
      };
    }

    const nextPhase = getNextPhase(phase);
    if (!nextPhase) {
      if (!isValidPhase(phase)) {
        return {
          ok: false,
          message: `Fase inválida: ${phase}`,
          details: [`Fases válidas: ${PHASES.join(', ')}`],
          fix_hint: 'Use `prismanage agent phase <fase>` para definir uma fase válida',
        };
      }
      return {
        ok: true,
        message: `Já está na última fase (${phase})`,
        details: ['Sessão completa. Merge e finalize com `prismanage github sync done`.'],
      };
    }

    setSessionPhase(sessionId, nextPhase);
    return {
      ok: true,
      message: `Fase avançada: ${phase} → ${nextPhase}`,
      details: [`Próximo comando sugerido: ${suggestNextCommand(nextPhase)}`],
    };
  },
};

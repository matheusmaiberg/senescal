/**
 * agent/phase/next.mjs — Meta-comando: avança para próxima fase.
 *
 * Comando: prismanage agent phase next
 */

import { getSessionPhase, getNextPhase, setSessionPhase, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-next',
  description: 'Avança para a próxima fase no registry e sugere o próximo comando',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const phase = getSessionPhase(sessionId);

    if (!phase) {
      console.log('Nenhuma fase ativa. Use `prismanage agent phase discover` para iniciar.');
      return;
    }

    const nextPhase = getNextPhase(phase);
    if (!nextPhase) {
      console.log(`Já está na última fase (${phase}). Sessão completa.`);
      return;
    }

    setSessionPhase(sessionId, nextPhase);
    console.log(`Fase avançada: ${phase} → ${nextPhase}`);
    console.log(`Próximo comando sugerido: ${suggestNextCommand(nextPhase)}`);
  },
};

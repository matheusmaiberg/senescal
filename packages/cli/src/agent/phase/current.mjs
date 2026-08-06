/**
 * agent/phase/current.mjs — Meta-comando: mostra fase atual da sessão.
 *
 * Comando: prismanage agent phase current
 */

import { getSessionPhase, PHASES, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-current',
  description: 'Mostra a fase atual da sessão no registry',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const phase = getSessionPhase(sessionId);

    if (!phase) {
      console.log('Nenhuma fase ativa. Use `prismanage agent phase discover` para iniciar.');
      return;
    }

    const idx = PHASES.indexOf(phase);
    const total = PHASES.length;

    console.log(`Fase atual: ${phase} (${idx + 1}/${total})`);
    console.log(`Próximo comando sugerido: ${suggestNextCommand(phase)}`);
  },
};

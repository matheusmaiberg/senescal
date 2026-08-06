/**
 * agent/phase/discover.mjs — Fase 1: descobrir necessidade.
 *
 * Comando: prismanage agent phase discover
 *
 * Inicia o fluxo definindo a fase como "discover" no registry.
 * O próximo passo é `prismanage github check context`.
 */

import { setSessionPhase, getCurrentSessionId, suggestNextCommand } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-discover',
  description: 'Fase 1 — inicia o fluxo (discover) e sugere check context',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    setSessionPhase(sessionId, 'discover', { type: 'issue' });
    console.log('Fase definida: discover (1/11)');
    console.log(`Próximo comando sugerido: ${suggestNextCommand('discover')}`);
  },
};

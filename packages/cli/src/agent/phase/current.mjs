/**
 * agent/phase/current.mjs — Meta-comando: mostra fase atual da sessão.
 *
 * Comando: prismanage agent phase current
 */

import { getSessionPhase, PHASES, isValidPhase, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-current',
  description: 'Mostra a fase atual da sessão no registry',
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

    const idx = PHASES.indexOf(phase);
    if (idx === -1) {
      return {
        ok: false,
        message: `Fase inválida no registry: ${phase}`,
        details: [`Fases válidas: ${PHASES.join(', ')}`],
        fix_hint: 'Use `prismanage agent phase <fase>` para definir uma fase válida',
      };
    }

    const total = PHASES.length;

    return {
      ok: true,
      message: `Fase atual: ${phase} (${idx + 1}/${total})`,
      details: [`Próximo comando sugerido: ${suggestNextCommand(phase)}`],
    };
  },
};

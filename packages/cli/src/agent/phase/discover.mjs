/**
 * agent/phase/discover.mjs — Fase 1: descobrir necessidade.
 *
 * Comando: prismanage agent phase discover
 *
 * Inicia o fluxo definindo a fase como "discover" no registry.
 * Se já houver uma fase ativa, avisa e não sobrescreve (protege progresso).
 */

import { getSessionPhase, setSessionPhase, PHASES, suggestNextCommand, getCurrentSessionId } from '../lib/phase-registry.mjs';

export default {
  name: 'agent-phase-discover',
  description: 'Fase 1 — inicia o fluxo (discover) e sugere check context',
  when: ['manual'],

  async run() {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);

    if (currentPhase && currentPhase !== 'discover') {
      return {
        ok: false,
        message: `Já existe uma fase ativa: ${currentPhase}`,
        details: [
          'Use `prismanage agent phase current` para verificar',
          'Para reiniciar, delete `.prismanage/registry/sessions.json` manualmente',
        ],
        fix_hint: 'O discover não sobrescreve uma sessão em andamento para proteger o progresso',
      };
    }

    setSessionPhase(sessionId, 'discover', { type: 'issue' });
    const idx = PHASES.indexOf('discover');
    const total = PHASES.length;

    return {
      ok: true,
      message: `Fase definida: discover (${idx + 1}/${total})`,
      details: [`Próximo comando sugerido: ${suggestNextCommand('discover')}`],
    };
  },
};

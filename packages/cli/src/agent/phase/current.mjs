/**
 * agent/phase/current.mjs — Meta-comando: mostra fase atual da sessão.
 *
 * Uso: prismanage agent phase current
 */

import { getSessionPhase, PHASES } from '../../lib/phase-registry.mjs';
import { suggestNextCommand } from '../../lib/phase-registry.mjs';

function getCurrentSessionId() {
  return process.cwd().replace(/\\/g, '/').toLowerCase();
}

export default function agentPhaseCurrent() {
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
}

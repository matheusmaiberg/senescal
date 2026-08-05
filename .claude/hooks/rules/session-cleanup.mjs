/**
 * rules/session-cleanup.mjs — Remove sessão do registry (SessionEnd).
 *
 * Contraparte de saída do session-identity: quando a sessão encerra (/clear,
 * logout, fechar janela), remove a entrada do registry de personas, liberando
 * a persona para o round-robin da próxima sessão.
 *
 * Roda no SessionEnd (não Stop): Stop dispara a CADA fim de turno e liberaria
 * a persona com a janela ainda aberta.
 *
 * Fail-open: qualquer erro → exit silencioso.
 */

import { removeSession } from '../conditions/session-identity.mjs';

export const meta = {
  name: 'session-cleanup',
  events: ['SessionEnd'],
  priority: 10,
  outputMode: 'combine',
};

export function matches() {
  return true; // sempre roda no SessionEnd
}

export function execute(input) {
  const sessionId = String(input.session_id || '');
  removeSession(sessionId);
  // Não retorna output (silencioso)
  return null;
}

/**
 * actions/hint.mjs — Retorna o output JSON de hint (PostToolUse/SessionStart).
 *
 * Injeta mensagem no contexto do modelo via additionalContext. NUNCA bloqueia —
 * só informa/sugere. Usado para "fronteiras de contexto", avisos de scopes,
 * novos recursos, etc.
 *
 * @param {string} message — texto a injetar no contexto
 * @param {'PostToolUse'|'SessionStart'} [event='PostToolUse']
 * @returns {object} — output JSON para stdout
 */
export function hint(message, event = 'PostToolUse') {
  return {
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext: message,
    },
  };
}

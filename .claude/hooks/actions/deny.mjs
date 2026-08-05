/**
 * actions/deny.mjs — Retorna o output JSON de deny (PreToolUse).
 *
 * Quem nega é o harness (permissionDecision: 'deny'), não o modelo. A mensagem
 * deve ser específica: nomear o comando, a razão, e a alternativa.
 *
 * @param {string} reason — mensagem para o modelo (AC-024 exige especificidade)
 * @returns {object} — output JSON para stdout
 */
export function deny(reason) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
}

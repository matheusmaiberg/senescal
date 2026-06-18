// Utilitários de validação reutilizáveis para campos de entrada do prismanage.

const BLANK_STRINGS = new Set([
  '',
  'null',
  'undefined',
  'todo',
  'fixme',
  'n/a',
  'na',
]);

/**
 * Retorna true se o valor for considerado vazio ou placeholder inválido.
 * Aceita string, array e null/undefined.
 */
export function isEmptyOrPlaceholder(value) {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length === 0 || BLANK_STRINGS.has(trimmed.toLowerCase());
  }
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * Valida um único campo obrigatório.
 * Retorna { ok: true, value } ou { ok: false, message }.
 */
export function assertNonEmpty(value, name) {
  if (isEmptyOrPlaceholder(value)) {
    return {
      ok: false,
      message: `${name} é obrigatório e não pode estar vazio`,
    };
  }
  return { ok: true, value };
}

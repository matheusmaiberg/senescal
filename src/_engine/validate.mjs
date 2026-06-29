/**
 * _engine/validate.mjs — Validação de contrato de plugins e resultados.
 *
 * Centraliza o schema implícito que o runner sempre confiou: a FORMA do plugin
 * (default export, run(), description/severity/when válidos) e a FORMA de cada
 * item de resultado. Em vez de confiar no contrato implícito, validamos e
 * devolvemos violações estruturadas — o runner rejeita plugins inválidos
 * (ex.: severity inválida) e sinaliza resultados malformados.
 */

export const VALID_SEVERITIES = ['error', 'warn', 'info'];
const SEVERITY_SET = new Set(VALID_SEVERITIES);

/** True se `sev` é uma severidade reconhecida. */
export function isValidSeverity(sev) {
  return typeof sev === 'string' && SEVERITY_SET.has(sev);
}

/**
 * Valida a FORMA de um plugin (o objeto default-exportado pelo módulo).
 *
 * @param {unknown} plugin
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validatePlugin(plugin) {
  if (!plugin || typeof plugin !== 'object') {
    return { ok: false, errors: ['plugin não exporta um objeto default'] };
  }

  const errors = [];
  if (typeof plugin.run !== 'function') {
    errors.push('falta a função run(ctx)');
  }
  if (plugin.description !== undefined && typeof plugin.description !== 'string') {
    errors.push('description deve ser string');
  }
  if (plugin.severity !== undefined && !isValidSeverity(plugin.severity)) {
    errors.push(
      `severity inválida: ${JSON.stringify(plugin.severity)} (esperado: ${VALID_SEVERITIES.join(' | ')})`,
    );
  }
  if (plugin.when !== undefined && !Array.isArray(plugin.when)) {
    errors.push('when deve ser array');
  }
  if (plugin.supports_dry_run !== undefined && typeof plugin.supports_dry_run !== 'boolean') {
    errors.push('supports_dry_run deve ser boolean');
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Valida a FORMA de um item de resultado já normalizado pelo runner.
 * Não muta nada — só reporta as violações do contrato.
 *
 * @param {unknown} item
 * @returns {string[]} lista de violações (vazia = ok)
 */
export function validateResultItem(item) {
  if (!item || typeof item !== 'object') return ['resultado não é objeto'];

  const v = [];
  if (typeof item.ok !== 'boolean') v.push('ok deve ser boolean');
  if (item.message != null && typeof item.message !== 'string') v.push('message deve ser string ou null');
  if (item.fix_hint != null && typeof item.fix_hint !== 'string') v.push('fix_hint deve ser string ou null');
  if (!Array.isArray(item.details)) v.push('details deve ser array');
  if (item.open_questions !== undefined && !Array.isArray(item.open_questions)) {
    v.push('open_questions deve ser array');
  }
  if (item.severity !== undefined && !isValidSeverity(item.severity)) {
    v.push(`severity inválida: ${JSON.stringify(item.severity)}`);
  }
  return v;
}

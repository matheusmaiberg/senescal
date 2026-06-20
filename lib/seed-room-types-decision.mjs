/**
 * Lógica pura de decisão do seed de room_types.
 *
 * Isolada em .mjs para ser testável pelo node --test sem depender de TSX ou de
 * imports de arquivos .ts do app/.
 */

/** @typedef {'create' | 'preserve' | 'reset'} SeedAction */

/**
 * Decide a ação do seed com base na existência do registro e na flag --force.
 * @param {boolean} exists
 * @param {boolean} force
 * @returns {SeedAction}
 */
export function decideSeedAction(exists, force) {
  if (!exists) return 'create'
  return force ? 'reset' : 'preserve'
}

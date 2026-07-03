/**
 * github/lib/actors.mjs — Mapa canônico papel→modelo (fonte única).
 *
 * Todo comentário escrito por um agente identifica papel + modelo.
 * O mapa é fixo para determinismo; o único ponto de variação permitido
 * é o override via config `journal.actors` (mesclado sobre o default).
 *
 * Camada 0: sem dependências internas (importável sem config carregado).
 * O override via config é feito em camada 3 (github.mjs) na função
 * `resolveActors()`.
 */

// ─── Mapa fixo papel→modelo ───────────────────────────────────────────────────

/**
 * Mapa canônico papel → modelo.
 * `null` = papel humano (sem modelo a exibir).
 *
 * @type {Readonly<Record<string, string|null>>}
 */
export const ACTORS = Object.freeze({
  'spec-planner': 'fable',
  'implementor':  'sonnet',
  'pr-reviewer':  'opus',
  'orquestrador': 'fable',
  'humano':       null,
});

// ─── Renderização ─────────────────────────────────────────────────────────────

/**
 * Renderiza o label de ator para exibição no diário ou em comentários.
 *
 * - Papel com modelo: `"implementor · sonnet"`
 * - Papel humano (modelo null): `"humano"`
 * - Papel desconhecido: lança Error com lista de papéis válidos
 *
 * @param {string} role — papel do ator (chave do mapa ACTORS ou mapa customizado)
 * @param {Readonly<Record<string, string|null>>} [actors] — mapa de atores (default: ACTORS)
 * @returns {string}
 * @throws {Error} se o papel não for reconhecido
 */
export function renderActor(role, actors = ACTORS) {
  if (!Object.prototype.hasOwnProperty.call(actors, role)) {
    const valid = Object.keys(actors).join(', ');
    throw new Error(
      `Papel desconhecido: "${role}". Papéis válidos: ${valid}`,
    );
  }
  const model = actors[role];
  return model === null ? role : `${role} · ${model}`;
}

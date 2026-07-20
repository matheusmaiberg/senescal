/**
 * github/lib/actors.mjs — Mapa canônico de papéis conhecidos (fonte única).
 *
 * Nenhum papel PINA um modelo: todos herdam o modelo da sessão
 * (`CLAUDE_CODE_SUBAGENT_MODEL='inherit'`). O mapa existe para (a) enumerar os
 * papéis válidos — `renderActor` falha-loud em papel desconhecido — e (b) servir
 * de ponto de extensão via config `journal.actors` (mesclado sobre o default),
 * onde um projeto PODE anexar um rótulo de modelo por papel para exibição.
 *
 * Camada 0: sem dependências internas (importável sem config carregado).
 * O override via config é feito em camada 3 (github.mjs) na função
 * `resolveActors()`.
 */

// ─── Mapa de papéis conhecidos ────────────────────────────────────────────────

/**
 * Mapa canônico papel → rótulo de modelo. `null` = papel sem modelo pinado
 * (herda o da sessão; renderiza só o nome do papel). Todo papel do pipeline é
 * `null` por padrão — um rótulo de modelo só entra via override de config.
 *
 * @type {Readonly<Record<string, string|null>>}
 */
export const ACTORS = Object.freeze({
  'spec-planner': null,
  'implementor':  null,
  'pr-reviewer':  null,
  'orquestrador': null,
  'humano':       null,
});

// ─── Renderização ─────────────────────────────────────────────────────────────

/**
 * Renderiza o label de ator para exibição no diário ou em comentários.
 *
 * - Papel com rótulo de modelo (via override de config): `"qa-bot · gemini"`
 * - Papel sem modelo pinado (null): só o nome (`"implementor"`, `"humano"`)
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

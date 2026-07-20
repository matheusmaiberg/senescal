/**
 * github/lib/actors.mjs — Mapa canônico de papéis conhecidos (fonte única).
 *
 * Nenhum papel PINA um modelo: todos herdam o modelo da sessão
 * (`CLAUDE_CODE_SUBAGENT_MODEL='inherit'`). O mapa existe para (a) enumerar os
 * papéis válidos — `renderActor` falha-loud em papel desconhecido — e (b) servir
 * de ponto de extensão via config `journal.actors` (mesclado sobre o default),
 * onde um projeto PODE anexar um rótulo de modelo por papel para exibição.
 *
 * TG-03 (docs/especificacoes/personas-registry): `ACTORS` é uma PROJEÇÃO do
 * registro unificado `lib/roles.mjs` (`resolveRoles()`/`projectComplete()`)
 * sobre o campo `model`, mantendo só os papéis onde `model` está PRESENTE no
 * RoleSpec (`test-author`/`quality-gate` nunca existiram em ACTORS — `model`
 * ausente, não `null` — ver lib/roles.mjs:33-35).
 *
 * Camada 0: sem dependências internas além de `../../lib/roles.mjs` (também
 * camada 0 — `resolveRoles()` sem `cfg` não lê config; importável sem config
 * carregado). O override via config é feito em camada 3 (github.mjs) na
 * função `resolveActors()`.
 */

import { resolveRoles, projectComplete } from '../../lib/roles.mjs';

// ─── Mapa de papéis conhecidos ────────────────────────────────────────────────

/**
 * Projeta `resolveRoles()` sobre o campo `model`, mantendo só os papéis onde
 * `model` está presente no RoleSpec. O predicado de "projeção completa" vive
 * em `roles.mjs` (`projectComplete`) — fonte única, não reimplementado aqui.
 * @returns {Readonly<Record<string, string|null>>}
 */
function buildActors() {
  const complete = projectComplete(resolveRoles(), ['model']);
  const out = {};
  for (const [role, picked] of Object.entries(complete)) {
    out[role] = picked.model;
  }
  return Object.freeze(out);
}

/**
 * Mapa canônico papel → rótulo de modelo. `null` = papel sem modelo pinado
 * (herda o da sessão; renderiza só o nome do papel). Todo papel do pipeline é
 * `null` por padrão — um rótulo de modelo só entra via override de config.
 *
 * @type {Readonly<Record<string, string|null>>}
 */
export const ACTORS = buildActors();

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

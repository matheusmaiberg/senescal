/**
 * lib/personas.mjs — Mapa canônico papel→persona (fonte única, VAZIA no núcleo).
 *
 * Análogo a github/lib/actors.mjs (papel→modelo), mas para identidade REALISTA
 * (nome, cargo, voz, conta GitHub própria) em vez do rótulo técnico "papel · modelo".
 * O núcleo nunca conhece nomes reais nem credenciais — PERSONAS_DEFAULT é sempre
 * {}. Conteúdo real vem do bloco `agents.personas` do manage.config.json do
 * projeto consumidor (override em camada 3 — ver resolvePersonas() em
 * github/lib/github.mjs).
 *
 * Fica em lib/ (não github/lib/) porque é consumido cross-domain (github/,
 * agent/, setup/) — mesmo motivo de manage-config.mjs/tokens.mjs já estarem aqui.
 *
 * Camada 0: sem dependências internas (importável sem config carregado).
 */

/** @type {Readonly<Record<string, object>>} */
export const PERSONAS_DEFAULT = Object.freeze({});

const REQUIRED_FIELDS = ['name', 'githubLogin', 'tokenEnv'];

/**
 * @param {string} role
 * @param {Readonly<Record<string, object>>} [personas]
 * @returns {object|null}
 */
export function getPersona(role, personas = PERSONAS_DEFAULT) {
  return personas[role] ?? null;
}

/**
 * "Nome (Cargo)", ou só "Nome" se não houver title. `null` se o papel não tem
 * persona configurada — o caller decide o fallback (tipicamente renderActor(role)).
 *
 * @param {string} role
 * @param {Readonly<Record<string, object>>} [personas]
 * @returns {string|null}
 */
export function renderPersonaLabel(role, personas = PERSONAS_DEFAULT) {
  const persona = getPersona(role, personas);
  if (!persona) return null;
  return persona.title ? `${persona.name} (${persona.title})` : persona.name;
}

/**
 * @param {string} role
 * @param {object} persona
 * @throws {Error} se a persona existir mas faltar campo obrigatório (name/githubLogin/tokenEnv)
 */
export function validatePersona(role, persona) {
  const missing = REQUIRED_FIELDS.filter((k) => !persona?.[k]);
  if (missing.length > 0) {
    throw new Error(
      `Persona "${role}" mal configurada em agents.personas — faltam campos: ${missing.join(', ')}`,
    );
  }
}

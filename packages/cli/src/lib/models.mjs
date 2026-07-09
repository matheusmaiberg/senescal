/**
 * lib/models.mjs — Resolver PURO de provider+modelo por papel e por sessão.
 *
 * Consome o registry (lib/providers.mjs) e o mapa papel→alias
 * (github/lib/actors.mjs) e produz objetos puros. Não faz I/O e NÃO lê
 * `process.env` diretamente — recebe `env` por parâmetro para ficar hermético
 * e testável. O valor da chave (`env[apiKeyEnv]`) é resolvido em memória e
 * jamais persistido por geradores.
 *
 * Camada 3 (consome Camada 0). Overrides de config entram aqui:
 *   - agents.defaultProvider   → provider da sessão (default: 'anthropic')
 *   - agents.providers         → merge sobre PROVIDERS (lib/providers.mjs)
 *   - agents.personas.<role>.provider → força provider do papel
 *   - agents.personas.<role>.model    → força model ID do papel (bypassa alias)
 */

import { ACTORS } from '../github/lib/actors.mjs';
import { mergeProviders, resolveModel, resolveProvider } from './providers.mjs';

const ALIASES = ['fable', 'opus', 'sonnet', 'haiku'];

/**
 * @param {object} [config]
 * @returns {string} provider id (default 'anthropic')
 */
export function resolveDefaultProvider(config = {}) {
  return config?.agents?.defaultProvider || 'anthropic';
}

/**
 * @param {string} role
 * @param {Readonly<Record<string, string|null>>} [actors]
 * @returns {string|null} alias (fable/opus/sonnet/haiku) ou null se desconhecido
 */
export function getRoleAlias(role, actors = ACTORS) {
  return Object.prototype.hasOwnProperty.call(actors, role) ? actors[role] : null;
}

/**
 * Resolve provider+modelo de um papel.
 *
 * @param {string} role
 * @param {{ config?: object, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {{ role:string, alias:string|null, providerId:string, baseUrl:string|null,
 *   apiKeyEnv:string, apiKey:string|null, model:string|null }}
 */
export function resolveRoleModel(role, { config = {}, env = process.env } = {}) {
  const providers = mergeProviders(config?.agents?.providers);
  const persona = config?.agents?.personas?.[role] || {};
  const providerId = persona.provider || resolveDefaultProvider(config);
  const provider = resolveProvider(providerId, providers);

  const explicitModel = persona.model ?? null;
  const alias = explicitModel ? null : getRoleAlias(role);
  const model = explicitModel ?? resolveModel(provider, alias);

  return {
    role,
    alias,
    providerId,
    baseUrl: provider.baseUrl,
    apiKeyEnv: provider.apiKeyEnv,
    apiKey: env?.[provider.apiKeyEnv] ?? null,
    model,
  };
}

/**
 * Monta o bloco de variáveis de ambiente da sessão para um provider (modo A:
 * um provider por sessão, modelos distintos por subagente via DEFAULT_*_MODEL).
 *
 * - Anthropic oficial: NÃO emite ANTHROPIC_BASE_URL (endpoint default).
 * - Chave: emite ANTHROPIC_AUTH_TOKEN e ANTHROPIC_API_KEY somente se presente
 *   em `env` (nunca persista este objeto em arquivo versionado).
 * - CLAUDE_CODE_SUBAGENT_MODEL='inherit' para NÃO sobrescrever o `model:` dos
 *   subagentes (cada um resolve pelo próprio frontmatter via DEFAULT_*_MODEL).
 *
 * @param {string} providerId
 * @param {{ config?: object, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {Record<string, string>}
 */
export function resolveSessionEnv(providerId, { config = {}, env = process.env } = {}) {
  const providers = mergeProviders(config?.agents?.providers);
  const provider = resolveProvider(providerId, providers);
  const out = {};

  if (provider.baseUrl) out.ANTHROPIC_BASE_URL = provider.baseUrl;

  const apiKey = env?.[provider.apiKeyEnv];
  if (apiKey) {
    out.ANTHROPIC_AUTH_TOKEN = apiKey;
    out.ANTHROPIC_API_KEY = apiKey;
  }

  if (provider.models.default) out.ANTHROPIC_MODEL = provider.models.default;
  for (const alias of ALIASES) {
    const m = provider.models[alias];
    if (m) out[`ANTHROPIC_DEFAULT_${alias.toUpperCase()}_MODEL`] = m;
  }
  out.CLAUDE_CODE_SUBAGENT_MODEL = 'inherit';

  return out;
}

/**
 * Lista providers (default + overrides de config) para inspeção read-only.
 * @param {object} [config]
 * @returns {Record<string, import('./providers.mjs').Provider>}
 */
export function listProviders(config = {}) {
  return mergeProviders(config?.agents?.providers);
}

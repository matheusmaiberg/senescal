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
 *   - agents.personas.<role>.provider → pedido de provider do papel (IGNORADO no
 *       Modo A — a sessão usa defaultProvider; sinalizado via providerOverrideIgnored)
 *   - agents.personas.<role>.model    → força model ID do papel (bypassa alias)
 *
 * Override chain completa (maior precedência primeiro):
 *   1. User-local:  ~/.prismanage/providers/*.toml  (auto-discovery)
 *   2. Config:      agents.providers (config.json)
 *   3. Bundled:     PROVIDERS hardcoded
 *
 * A cadeia é montada por `resolveProviders(config)` em lib/providers.mjs.
 */

import { ACTORS } from '../github/lib/actors.mjs';
import { resolveProviders, resolveModel, resolveProvider } from './providers.mjs';

const ALIASES = ['opus', 'sonnet', 'haiku'];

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
 * @returns {string|null} alias (opus/sonnet/haiku) ou null se desconhecido
 */
export function getRoleAlias(role, actors = ACTORS) {
  return Object.prototype.hasOwnProperty.call(actors, role) ? actors[role] : null;
}

/**
 * Resolve provider+modelo de um papel.
 *
 * **Bypass de validação**: `persona.model` é o model ID real, passado direto
 * ao `model` do retorno — NÃO é validado contra `provider.models`. Razão:
 * providers aceitam models além dos aliases canônicos (ex.: Anthropic oficial
 * com modelos experimentais como `claude-opus-4-8`), e o resolver é PURO
 * (sem side effects, sem log). Validação de consistência pertence ao
 * DIAGNÓSTICO (`prismanage agent check providers`), não ao runtime.
 *
 * @param {string} role
 * @param {{ config?: object, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {{ role:string, alias:string|null, providerId:string,
 *   requestedProvider:string|null, providerOverrideIgnored:boolean,
 *   baseUrl:string|null, apiKeyEnv:string, apiKey:string|null, model:string|null }}
 */
export function resolveRoleModel(role, { config = {}, env = process.env } = {}) {
  const providers = resolveProviders(config);
  const persona = config?.agents?.personas?.[role] || {};

  // Modo A: a sessão usa SEMPRE o defaultProvider. persona.provider é um pedido
  // (honrado só na Fase 2/router); aqui é sinalizado como ignorado.
  const defaultProvider = resolveDefaultProvider(config);
  const requestedProvider = persona.provider || null;
  const providerOverrideIgnored = !!(requestedProvider && requestedProvider !== defaultProvider);
  const providerId = defaultProvider;
  const provider = resolveProvider(providerId, providers);

  const explicitModel = persona.model ?? null;
  const alias = explicitModel ? null : getRoleAlias(role);
  // Sem model explícito e sem alias (papel desconhecido) ⇒ null (não inventa default).
  const model = explicitModel ?? (alias ? resolveModel(provider, alias) : null);

  return {
    role,
    alias,
    providerId,
    requestedProvider,
    providerOverrideIgnored,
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
 * - Chave: emite ANTHROPIC_AUTH_TOKEN (canônico — é o que o Claude Code lê) e
 *   ANTHROPIC_API_KEY (compatibilidade com versões antigas do Claude Code)
 *   somente se presente em `env`. Ambos têm o mesmo valor; nunca persista este
 *   objeto em arquivo versionado (é segredo).
 * - CLAUDE_CODE_SUBAGENT_MODEL='inherit' para NÃO sobrescrever o `model:` dos
 *   subagentes (cada um resolve pelo próprio frontmatter via DEFAULT_*_MODEL).
 * - CLAUDE_CODE_AUTO_COMPACT_WINDOW: janela real do provider (provider.contextWindow),
 *   só quando declarada — alinha o auto-compact do Claude Code ao modelo.
 *
 * @param {string} providerId
 * @param {{ config?: object, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {Record<string, string>}
 */
export function resolveSessionEnv(providerId, { config = {}, env = process.env } = {}) {
  const providers = resolveProviders(config);
  const provider = resolveProvider(providerId, providers);
  const out = {};

  if (provider.baseUrl) out.ANTHROPIC_BASE_URL = provider.baseUrl;

  // Chave: emite ambos os nomes por compatibilidade. O Claude Code lê
  // ANTHROPIC_AUTH_TOKEN (canônico desde 2024); versões antigas liam
  // ANTHROPIC_API_KEY. Manter os dois até que a base de usuários esteja
  // homogênea — remover API_KEY exige audit de versões em produção.
  // (Mesma convenção em setup/run/providers.mjs:122-123.)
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

  // Janela de contexto do modelo default: alinha o auto-compact do Claude Code à
  // janela real do provider. Só omite quando null/undefined (Anthropic oficial = null
  // ⇒ deixa o Claude Code decidir, incluindo o auto-upgrade p/ 1M). 0 é emitido
  // como '0' — valor válido, mesmo que semanticamente atípico.
  if (provider.contextWindow != null) {
    out.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(provider.contextWindow);
  }

  out.CLAUDE_CODE_SUBAGENT_MODEL = 'inherit';

  return out;
}

/**
 * Lista providers (bundled + config + user-local TOML) para inspeção read-only.
 * @param {object} [config]
 * @returns {Record<string, import('./providers.mjs').Provider>}
 */
export function listProviders(config = {}) {
  return resolveProviders(config);
}

/**
 * Lista os model IDs efetivos declarados em um provider (valores não-null de
 * `provider.models`). Útil para diagnóstico — não para validação runtime.
 *
 * Ex.: para kimi-code retorna `Set { 'kimi-for-coding' }`; para anthropic
 * (todos os alias null) retorna `Set {}` vazio.
 *
 * @param {import('./providers.mjs').Provider} provider
 * @returns {Set<string>}
 */
export function listProviderModelIds(provider) {
  const ids = new Set();
  for (const v of Object.values(provider?.models ?? {})) {
    if (v != null) ids.add(v);
  }
  return ids;
}

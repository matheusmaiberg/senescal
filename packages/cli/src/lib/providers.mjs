/**
 * lib/providers.mjs — Registry canônico de providers de LLM (fonte única).
 *
 * Um "provider" é um endpoint compatível com a API Anthropic Messages que o
 * Claude Code consome via `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN`. Aqui
 * vivem SÓ dados (sem segredos): `apiKeyEnv` é o NOME da env var que contém a
 * chave — nunca o valor. O valor é resolvido em memória em lib/models.mjs.
 *
 * Campos do `Provider`:
 *   - `protocol`: string. Identificador do protocolo de API (hoje sempre
 *     `'anthropic'` — todos os providers são Anthropic Messages-compatible).
 *     É propagado para `.claude/providers/active.json` pelo `setup run providers`
 *     para consumo externo/futuro; o prismanage não toma decisões internas
 *     baseadas neste campo. Reservado para suportar protocolos alternativos
 *     (OpenAI, Gemini) sem quebrar o artifact.
 *
 * `contextWindow` (opcional, em tokens): janela do modelo `default` da sessão.
 * Quando presente, lib/models.mjs emite `CLAUDE_CODE_AUTO_COMPACT_WINDOW` para o
 * auto-compact do Claude Code respeitar a janela real. `null` = deixa o Claude
 * Code decidir (ex.: Anthropic oficial, com auto-upgrade p/ 1M).
 *
 * Camada 0: sem dependências internas (importável sem config carregado).
 * Overrides/adições via config `agents.providers` são mesclados em camada 3
 * (lib/models.mjs) — mesma convenção de actors.mjs/personas.mjs.
 *
 * Override chain (maior precedência primeiro):
 *   1. User-local:  ~/.prismanage/providers/*.toml  (auto-discovery, camada 1)
 *   2. Config:      agents.providers (config.json)  (camada 2)
 *   3. Bundled:     PROVIDERS hardcoded              (fallback garantido)
 *
 * Princípio: novo provider = entrada nova aqui (+ opcional override em config),
 * zero `if (provider === 'x')` espalhado por consumers.
 */

import { loadUserProviders } from './providers-toml.mjs';

/** @type {Readonly<Record<string, Provider>>} */
export const PROVIDERS = Object.freeze({
  anthropic: {
    protocol: 'anthropic',
    baseUrl: null, // null = endpoint oficial Anthropic (Claude Code default)
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    // null = deixa o Claude Code decidir a janela (inclui auto-upgrade p/ 1M em
    // Opus/Sonnet). Não emitimos CLAUDE_CODE_AUTO_COMPACT_WINDOW nesse caso.
    contextWindow: null,
    // null = alias Claude nativo (sem remapeamento)
    models: { opus: null, sonnet: null, haiku: null, default: null },
  },
  'kimi-code': {
    protocol: 'anthropic',
    baseUrl: 'https://api.kimi.com/coding',
    apiKeyEnv: 'KIMI_API_KEY',
    // Kimi K2.x Code: janela real de 256K. O Claude Code nativo não reconhece o
    // ID e capa o auto-compact em 200K; um gateway/router desbloqueia os 256K.
    contextWindow: 256000,
    // Kimi Code expõe um único modelo; todos os papéis/subagentes caem nele.
    models: {
      opus: 'kimi-for-coding',
      sonnet: 'kimi-for-coding',
      haiku: 'kimi-for-coding',
      default: 'kimi-for-coding',
    },
  },
  zai: {
    protocol: 'anthropic',
    baseUrl: 'https://api.z.ai/api/anthropic',
    apiKeyEnv: 'ZAI_API_KEY',
    // GLM-4.6+ (glm-5.2/glm-4.7 = modelo default da sessão): 200K de contexto.
    contextWindow: 200000,
    // Z.AI/GLM tem vários modelos — mapeamento por tier (validado HTTP 200).
    models: {
      opus: 'glm-5.2',
      sonnet: 'glm-4.7',
      haiku: 'glm-4.5-flash',
      default: 'glm-5.2',
    },
  },
  qwen: {
    protocol: 'anthropic',
    // Alibaba Cloud token-plan — endpoint Anthropic-compatible regional (AP-SE1).
    baseUrl: 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/apps/anthropic',
    apiKeyEnv: 'QWEN_API_KEY',
    // Qwen 3.x: 200K tokens de contexto (mesmo tier que Z.AI).
    contextWindow: 200000,
    // Tier por capacidade: opus=preview max, sonnet=plus (default), haiku=flash.
    models: {
      opus: 'qwen3.8-max-preview',
      sonnet: 'qwen3.7-plus',
      haiku: 'qwen3.6-flash',
      default: 'qwen3.7-plus',
    },
  },
});

/**
 * @param {string} id
 * @param {Readonly<Record<string, Provider>>} [providers]
 * @returns {Provider}
 * @throws {Error} se o provider não existir
 */
export function resolveProvider(id, providers = PROVIDERS) {
  if (!Object.prototype.hasOwnProperty.call(providers, id)) {
    const valid = Object.keys(providers).join(', ');
    throw new Error(`Provider desconhecido: "${id}". Providers válidos: ${valid}`);
  }
  return providers[id];
}

/**
 * Resolve um alias de papel (opus/sonnet/haiku/default) para o model ID
 * do provider. `null` significa "passthrough" (usa o alias Claude nativo).
 *
 * @param {Provider} provider
 * @param {string|null|undefined} alias
 * @returns {string|null}
 */
export function resolveModel(provider, alias) {
  const key = alias && provider.models[alias] !== undefined ? alias : 'default';
  return provider.models[key] ?? provider.models.default ?? null;
}

/**
 * Valida a forma de um provider. Throw com mensagem clara apontando o id
 * e o campo faltante. Chamada no RESULTADO de mergeProviders — override
 * parcial é permitido (provider existente na base é complementado), mas
 * o mapa final precisa ter todos os campos obrigatórios.
 *
 * @param {string} id
 * @param {object} p
 * @throws {Error} se faltar campo obrigatório
 */
function validateProvider(id, p) {
  if (!p || typeof p !== 'object') {
    throw new Error(`Provider "${id}" é inválido: esperava objeto, veio ${typeof p}`);
  }
  if (typeof p.apiKeyEnv !== 'string' || !/^[A-Z_]+$/.test(p.apiKeyEnv)) {
    throw new Error(`Provider "${id}" missing/invalid apiKeyEnv (string /[A-Z_]+/). Override parcial em provider inexistente na base?`);
  }
  if (typeof p.protocol !== 'string') {
    throw new Error(`Provider "${id}" missing protocol (string). Override parcial em provider inexistente na base?`);
  }
  if (!p.models || typeof p.models !== 'object' || !('default' in p.models)) {
    throw new Error(`Provider "${id}" missing models.default. Override parcial em provider inexistente na base?`);
  }
  // baseUrl/contextWindow: optional, tipos validados se presentes
  if (p.baseUrl !== null && typeof p.baseUrl !== 'string') {
    throw new Error(`Provider "${id}" baseUrl deve ser string|null`);
  }
  if (p.contextWindow !== undefined && p.contextWindow !== null && typeof p.contextWindow !== 'number') {
    throw new Error(`Provider "${id}" contextWindow deve ser number|null|undefined`);
  }
}

/**
 * Mescla overrides de config (`agents.providers`) sobre o registry default.
 * Override é raso por provider: campos top-level substituem; `models` faz
 * merge raso (permite trocar um tier sem redeclarar todos).
 *
 * @param {Readonly<Record<string, object>>} [overrides]
 * @param {Readonly<Record<string, Provider>>} [base]
 * @returns {Record<string, Provider>}
 */
export function mergeProviders(overrides = {}, base = PROVIDERS) {
  const merged = { ...base };
  for (const [id, ov] of Object.entries(overrides || {})) {
    const cur = merged[id] || {};
    merged[id] = {
      ...cur,
      ...ov,
      models: { ...(cur.models || {}), ...((ov && ov.models) || {}) },
    };
  }
  // Valida o resultado final — não o override em si. Override parcial é legítimo
  // quando o provider já existe na base; o merge complementa. Mas o mapa final
  // precisa satisfazer o contrato de Provider.
  for (const [id, p] of Object.entries(merged)) {
    validateProvider(id, p);
  }
  return merged;
}

/**
 * Monta a cadeia completa de providers: bundled → config → user-local TOML.
 * Override chain (maior precedência primeiro):
 *   1. User-local:  ~/.prismanage/providers/*.toml
 *   2. Config:      agents.providers (config.json)
 *   3. Bundled:     PROVIDERS hardcoded
 *
 * @param {object} [config] — config do prismanage (opcional)
 * @returns {Record<string, Provider>}
 */
export function resolveProviders(config = {}) {
  const withConfig = mergeProviders(config?.agents?.providers, PROVIDERS);
  const userLocal = loadUserProviders();
  return mergeProviders(userLocal, withConfig);
}

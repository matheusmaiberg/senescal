/**
 * lib/provider-probe.mjs — Probe de conectividade por provider (ports & adapters
 * por protocol). Cada protocol tem um adapter; adapter default = 'anthropic'
 * (compativel com todos os bundled atuais, que sao proxies Anthropic-compat).
 *
 * Camada 2 (I/O controlado): usa fetch nativo (Node 18+). NAO le process.env —
 * recebe a apiKey por parametro (hermetico/testavel). NUNCA loga/exibe a apiKey
 * em mensagens ou erros.
 *
 * Novo protocol no futuro = nova entrada em PROBES; consumers (o comando
 * `agent check providers --ping`) nao mudam (factory pattern).
 */

/**
 * Resultado do probe de um provider.
 * @typedef {Object} ProbeResult
 * @property {boolean}  ok              — true sse status em [200, 299, 429]
 *                                       (429 = "existe, so esta throttled")
 * @property {number|null} status       — HTTP status code (null se network/timeout)
 * @property {number}   latencyMs       — round-trip em ms
 * @property {string}   label           — 'ok' | 'unauthorized' | 'rate_limited' |
 *                                       'server_error' | 'timeout' | 'network_error'
 * @property {string|null} message      — mensagem curta (NUNCA inclui apiKey)
 * @property {number|null} retryAfterSec — de `Retry-After` ou rate-limit reset headers
 * @property {Object|null} rateLimit    — extrai rate-limit headers quando presentes
 * @property {number|null}   rateLimit.requestsLimit     — anthropic-ratelimit-requests-limit
 * @property {number|null}   rateLimit.requestsRemaining — anthropic-ratelimit-requests-remaining
 * @property {string|null}   rateLimit.reset             — ISO timestamp ou "Xs"
 */

/**
 * Probe de um provider. Dispatch por `provider.protocol` (factory pattern).
 *
 * @param {import('./providers.mjs').Provider} provider
 * @param {{ apiKey?: string|null, timeoutMs?: number }} [opts]
 * @returns {Promise<ProbeResult>}
 */
export async function probeProvider(provider, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 5000;
  const apiKey = opts.apiKey ?? null;
  // Factory: dispatch por protocol. Unknown protocol cai no adapter default
  // (anthropic), ja que todos os bundled atuais sao Anthropic-compat.
  const fn = PROBES[provider.protocol] ?? PROBES.anthropic;
  return fn(provider, { apiKey, timeoutMs });
}

/**
 * Extrai headers de rate limit do Anthropic (ou proxies compativeis).
 * @param {Headers} headers
 * @returns {Pick<ProbeResult, 'rateLimit' | 'retryAfterSec'>}
 */
function extractRateLimit(headers) {
  const rateLimit = {
    requestsLimit: null,
    requestsRemaining: null,
    reset: null,
  };
  const reqLimit = headers.get('anthropic-ratelimit-requests-limit');
  if (reqLimit != null) rateLimit.requestsLimit = Number(reqLimit);
  const reqRem = headers.get('anthropic-ratelimit-requests-remaining');
  if (reqRem != null) rateLimit.requestsRemaining = Number(reqRem);
  const reset =
    headers.get('anthropic-ratelimit-requests-reset') ??
    headers.get('anthropic-ratelimit-tokens-reset');
  if (reset != null) rateLimit.reset = reset;

  // Retry-After (RFC 7231) — segundos ou HTTP-date. Convertemos para segundos.
  let retryAfterSec = null;
  const retryAfter = headers.get('retry-after');
  if (retryAfter != null) {
    const asNum = Number(retryAfter);
    if (Number.isFinite(asNum)) {
      retryAfterSec = asNum;
    } else {
      // HTTP-date: tenta parsear; se falhar, mantem null.
      const t = Date.parse(retryAfter);
      if (!Number.isNaN(t)) {
        retryAfterSec = Math.max(0, Math.round((t - Date.now()) / 1000));
      }
    }
  }
  // Fallback: reset do rate-limit em formato "Xs".
  if (retryAfterSec == null && rateLimit.reset != null) {
    const m = /^(\d+)s$/.exec(rateLimit.reset);
    if (m) retryAfterSec = Number(m[1]);
  }

  const hasRateLimitData =
    rateLimit.requestsLimit != null ||
    rateLimit.requestsRemaining != null ||
    rateLimit.reset != null;

  return {
    rateLimit: hasRateLimitData ? rateLimit : null,
    retryAfterSec,
  };
}

/**
 * Probe para protocol 'anthropic' (Anthropic oficial e proxies compativeis:
 * Kimi Code, Z.AI, Qwen). Estrategia conservadora (zero side-effect):
 *   - HEAD na baseUrl (raiz).
 *   - Se 405 (Method Not Allowed) -> GET em `/v1/models` (Anthropic tem).
 *   - Se GET `/v1/models` 404 -> GET na raiz `/` (fallback final).
 *   - Timeout via AbortController.
 */
async function probeAnthropicCompatible(provider, { apiKey, timeoutMs }) {
  const base = provider.baseUrl ?? 'https://api.anthropic.com';
  const headers = { accept: 'application/json' };
  if (apiKey) {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  }

  const started = Date.now();

  const attempts = [
    { method: 'HEAD', path: '/' },
    { method: 'GET', path: '/v1/models' },
    { method: 'GET', path: '/' },
  ];

  let lastResponse = null;
  let lastError = null;

  for (const { method, path } of attempts) {
    const url = base.replace(/\/+$/, '') + path;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method,
        headers,
        signal: controller.signal,
      });
      clearTimeout(timer);
      lastResponse = response;

      // HEAD / 404 ou 405: raiz nao serve HEAD — cascata para GET /v1/models.
      if (method === 'HEAD' && path === '/' && (response.status === 404 || response.status === 405)) continue;
      // 401/403 em qualquer rota: auth issue — paramos, temos a resposta.
      if (response.status === 401 || response.status === 403) break;
      // 404 em GET /v1/models: rota nao existe — cascata para GET /.
      if (path === '/v1/models' && response.status === 404) continue;

      break;
    } catch (err) {
      clearTimeout(timer);
      if (err.name === 'AbortError') {
        return {
          ok: false,
          status: null,
          latencyMs: Date.now() - started,
          label: 'timeout',
          message: `timeout apos ${timeoutMs}ms`,
          retryAfterSec: null,
          rateLimit: null,
        };
      }
      lastError = err;
      continue;
    }
  }

  const latencyMs = Date.now() - started;

  if (!lastResponse) {
    return {
      ok: false,
      status: null,
      latencyMs,
      label: 'network_error',
      message: lastError?.message ?? 'falha de rede',
      retryAfterSec: null,
      rateLimit: null,
    };
  }

  const { rateLimit, retryAfterSec } = extractRateLimit(lastResponse.headers);
  const status = lastResponse.status;

  if (status >= 200 && status <= 299) {
    return {
      ok: true,
      status,
      latencyMs,
      label: 'ok',
      message: 'ok',
      retryAfterSec,
      rateLimit,
    };
  }
  if (status === 401 || status === 403) {
    return {
      ok: false,
      status,
      latencyMs,
      label: 'unauthorized',
      // NUNCA ecoar a apiKey. Mensagem generica.
      message: 'chave invalida ou ausente',
      retryAfterSec,
      rateLimit,
    };
  }
  if (status === 429) {
    return {
      ok: true,
      status,
      latencyMs,
      label: 'rate_limited',
      message: retryAfterSec != null
        ? `rate limited (retry em ${retryAfterSec}s)`
        : 'rate limited (sem retry-after)',
      retryAfterSec,
      rateLimit,
    };
  }
  if (status === 405) {
    return {
      ok: true,
      status,
      latencyMs,
      label: 'ok',
      message: 'ok (endpoint vivo, metodo nao permitido)',
      retryAfterSec,
      rateLimit,
    };
  }
  if (status >= 500) {
    return {
      ok: false,
      status,
      latencyMs,
      label: 'server_error',
      message: `server error (${status})`,
      retryAfterSec,
      rateLimit,
    };
  }
  return {
    ok: false,
    status,
    latencyMs,
    label: 'server_error',
    message: `status inesperado (${status})`,
    retryAfterSec,
    rateLimit,
  };
}

/**
 * Factory de probes por protocol.
 * @type {Record<string, (provider: import('./providers.mjs').Provider, opts: { apiKey: string|null, timeoutMs: number }) => Promise<ProbeResult>>}
 */
const PROBES = {
  anthropic: probeAnthropicCompatible,
  // Futuro:
  // openai: probeOpenAI,
  // gemini: probeGemini,
};

/**
 * Testes de lib/provider-probe.mjs — probe de conectividade por provider.
 *
 * Mock de `global.fetch` via node:test `mock`. Cada teste salva/restaura o
 * fetch original para nao contaminar outros testes.
 *
 * Rodar: cd packages/cli && node --test test/provider-probe.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { probeProvider } from '../src/lib/provider-probe.mjs';

const originalFetch = globalThis.fetch;

function restoreFetch() {
  globalThis.fetch = originalFetch;
}

/**
 * Monta um mock de fetch que retorna a resposta configurada.
 * Headers sao case-insensitive no fetch real — o mock simula com Map.
 */
function mockFetch({ status, headers = {}, body = '', delayMs = 0 }) {
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const response = {
    status,
    ok: status >= 200 && status <= 299,
    headers: {
      get(name) {
        return headerMap.get(name.toLowerCase()) ?? null;
      },
    },
    text: async () => body,
    json: async () => (body ? JSON.parse(body) : {}),
  };
  return async (..._args) => {
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    return response;
  };
}

/** Mock que rejeita com o erro configurado. */
function mockFetchReject(err) {
  return async () => {
    throw err;
  };
}

/** Provider factory. */
function makeProvider(overrides = {}) {
  return {
    protocol: 'anthropic',
    baseUrl: 'https://api.example.com',
    apiKeyEnv: 'EXAMPLE_API_KEY',
    contextWindow: 200000,
    models: { opus: null, sonnet: null, haiku: null, default: null },
    ...overrides,
  };
}

test('probeProvider: 200 com rate-limit headers -> ok + rateLimit preenchido', async () => {
  globalThis.fetch = mockFetch({
    status: 200,
    headers: {
      'anthropic-ratelimit-requests-limit': '1000',
      'anthropic-ratelimit-requests-remaining': '999',
      'anthropic-ratelimit-requests-reset': '60s',
    },
  });
  try {
    const result = await probeProvider(makeProvider(), { apiKey: 'test-key' });
    assert.equal(result.ok, true);
    assert.equal(result.label, 'ok');
    assert.equal(result.status, 200);
    assert.ok(result.latencyMs >= 0);
    assert.notEqual(result.rateLimit, null);
    assert.equal(result.rateLimit.requestsLimit, 1000);
    assert.equal(result.rateLimit.requestsRemaining, 999);
    assert.equal(result.rateLimit.reset, '60s');
    assert.equal(result.retryAfterSec, 60); // derivado do reset "60s"
    assert.equal(result.message, 'ok');
  } finally {
    restoreFetch();
  }
});

test('probeProvider: 401 -> ok=false, label=unauthorized, mensagem NAO contem apiKey', async () => {
  globalThis.fetch = mockFetch({ status: 401 });
  try {
    const apiKey = 'sk-ant-super-secret-key-1234567890';
    const result = await probeProvider(makeProvider(), { apiKey });
    assert.equal(result.ok, false);
    assert.equal(result.label, 'unauthorized');
    assert.equal(result.status, 401);
    // Seguranca: a mensagem NUNCA contem a apiKey.
    assert.ok(!result.message.includes(apiKey));
    assert.ok(!result.message.includes('sk-ant'));
  } finally {
    restoreFetch();
  }
});

test('probeProvider: 429 com Retry-After -> ok=true, label=rate_limited, retryAfterSec=30', async () => {
  globalThis.fetch = mockFetch({
    status: 429,
    headers: { 'retry-after': '30' },
  });
  try {
    const result = await probeProvider(makeProvider(), { apiKey: 'test-key' });
    assert.equal(result.ok, true);
    assert.equal(result.label, 'rate_limited');
    assert.equal(result.retryAfterSec, 30);
  } finally {
    restoreFetch();
  }
});

test('probeProvider: 429 sem Retry-After -> ok=true, label=rate_limited, retryAfterSec=null', async () => {
  globalThis.fetch = mockFetch({ status: 429 });
  try {
    const result = await probeProvider(makeProvider(), { apiKey: 'test-key' });
    assert.equal(result.ok, true);
    assert.equal(result.label, 'rate_limited');
    assert.equal(result.retryAfterSec, null);
    assert.ok(result.message.includes('sem retry-after'));
  } finally {
    restoreFetch();
  }
});

test('probeProvider: 500 -> ok=false, label=server_error', async () => {
  globalThis.fetch = mockFetch({ status: 500 });
  try {
    const result = await probeProvider(makeProvider(), { apiKey: 'test-key' });
    assert.equal(result.ok, false);
    assert.equal(result.label, 'server_error');
    assert.equal(result.status, 500);
  } finally {
    restoreFetch();
  }
});

test('probeProvider: timeout (AbortError) -> ok=false, label=timeout', async () => {
  // AbortError lancado imediatamente.
  const abortErr = new Error('The operation was aborted');
  abortErr.name = 'AbortError';
  globalThis.fetch = mockFetchReject(abortErr);
  try {
    const result = await probeProvider(makeProvider(), { apiKey: 'test-key', timeoutMs: 100 });
    assert.equal(result.ok, false);
    assert.equal(result.label, 'timeout');
    assert.equal(result.status, null);
    assert.ok(result.latencyMs >= 0);
  } finally {
    restoreFetch();
  }
});

test('probeProvider: network error (TypeError) -> ok=false, label=network_error', async () => {
  globalThis.fetch = mockFetchReject(new TypeError('failed to fetch'));
  try {
    const result = await probeProvider(makeProvider(), { apiKey: 'test-key' });
    assert.equal(result.ok, false);
    assert.equal(result.label, 'network_error');
    assert.equal(result.status, null);
    assert.ok(result.message.includes('failed to fetch'));
  } finally {
    restoreFetch();
  }
});

test('probeProvider: baseUrl=null (anthropic oficial) -> usa https://api.anthropic.com', async () => {
  let capturedUrl = null;
  globalThis.fetch = async (url) => {
    capturedUrl = url;
    return {
      status: 200,
      ok: true,
      headers: { get: () => null },
    };
  };
  try {
    const provider = makeProvider({ baseUrl: null });
    await probeProvider(provider, { apiKey: 'test-key' });
    assert.ok(capturedUrl != null);
    assert.ok(
      capturedUrl.startsWith('https://api.anthropic.com'),
      `expected URL to start with https://api.anthropic.com, got ${capturedUrl}`,
    );
  } finally {
    restoreFetch();
  }
});

test('probeProvider: protocol desconhecido -> cai no adapter default (anthropic)', async () => {
  let capturedUrl = null;
  globalThis.fetch = async (url) => {
    capturedUrl = url;
    return {
      status: 200,
      ok: true,
      headers: { get: () => null },
    };
  };
  try {
    const provider = makeProvider({
      protocol: 'openai', // desconhecido
      baseUrl: 'https://api.openai.com',
    });
    const result = await probeProvider(provider, { apiKey: 'test-key' });
    // Usa o adapter anthropic (default) — HEAD em /, que retorna 200 do mock.
    assert.equal(result.ok, true);
    assert.ok(capturedUrl.includes('api.openai.com'));
  } finally {
    restoreFetch();
  }
});

test('probeProvider: NAO le process.env — apiKey vem por parametro (hermetico)', async () => {
  // Mesmo sem env var setada, probe roda e envia a key passada por parametro.
  let sentHeaders = null;
  globalThis.fetch = async (_url, init) => {
    sentHeaders = init?.headers ?? null;
    return {
      status: 200,
      ok: true,
      headers: { get: () => null },
    };
  };
  try {
    // Nenhuma env var configurada.
    const savedEnv = process.env.TEST_PROBE_KEY;
    delete process.env.TEST_PROBE_KEY;
    try {
      await probeProvider(makeProvider(), { apiKey: 'explicit-key' });
      assert.notEqual(sentHeaders, null);
      assert.equal(sentHeaders['x-api-key'], 'explicit-key');
    } finally {
      if (savedEnv !== undefined) process.env.TEST_PROBE_KEY = savedEnv;
    }
  } finally {
    restoreFetch();
  }
});

test('probeProvider: sem apiKey -> nao envia x-api-key nem anthropic-version', async () => {
  let sentHeaders = null;
  globalThis.fetch = async (_url, init) => {
    sentHeaders = init?.headers ?? null;
    return {
      status: 200,
      ok: true,
      headers: { get: () => null },
    };
  };
  try {
    await probeProvider(makeProvider(), { apiKey: null });
    assert.notEqual(sentHeaders, null);
    assert.equal(sentHeaders['x-api-key'], undefined);
    assert.equal(sentHeaders['anthropic-version'], undefined);
  } finally {
    restoreFetch();
  }
});

test('probeProvider: HEAD 405 -> cascata para GET /v1/models', async () => {
  let callCount = 0;
  globalThis.fetch = async (_url, init) => {
    callCount++;
    if (init.method === 'HEAD') {
      return { status: 405, ok: false, headers: { get: () => null } };
    }
    if (_url.includes('/v1/models')) {
      return { status: 200, ok: true, headers: { get: () => null } };
    }
    return { status: 404, ok: false, headers: { get: () => null } };
  };
  try {
    const result = await probeProvider(makeProvider(), { apiKey: 'test-key' });
    assert.equal(result.ok, true);
    assert.equal(result.label, 'ok');
    assert.ok(callCount >= 2, `expected at least 2 attempts (HEAD then GET), got ${callCount}`);
  } finally {
    restoreFetch();
  }
});

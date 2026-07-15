/**
 * test/packet-cache.test.mjs — cache do packet por ref sobre lib/cache.mjs (TG-09/CTX-011)
 *
 * Foco: `memoizePacketByRef` (lib/context/packet.mjs) memoiza a montagem do
 * ContextPacket por `ref` sobre o cache in-process existente (lib/cache.mjs) —
 * N chamadas com a MESMA ref dentro do TTL viram 1 única montagem (o MESMO
 * objeto de packet). Os testes de integração exercitam a fiação real em
 * `readContext` (github/lib/context-read.mjs): só o caminho de produção
 * (gateway default) cacheia; gateway injetado NUNCA cacheia; rejeição nunca
 * fica cacheada.
 */

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  memoizePacketByRef,
  PACKET_CACHE_TTL_MS,
  makeContextPacket,
} from '../src/lib/context/packet.mjs';
import { clearCache } from '../src/lib/cache.mjs';
import { readContext } from '../src/github/lib/context-read.mjs';

beforeEach(() => clearCache());

// ─── memoizePacketByRef (unit) ───────────────────────────────────────────────

test('memoizePacketByRef: hit dentro do TTL — 3 chamadas sequenciais mesma ref rodam o builder 1x, mesmo objeto', async () => {
  let mounts = 0;
  async function buildTtlHit(ref) {
    mounts++;
    return makeContextPacket({ ref });
  }
  const cached = memoizePacketByRef(buildTtlHit);

  const p1 = await cached('acme/repo#1');
  const p2 = await cached('acme/repo#1');
  const p3 = await cached('acme/repo#1');

  assert.equal(mounts, 1);
  assert.equal(p1, p2);
  assert.equal(p2, p3);
});

test('memoizePacketByRef: refs distintas geram montagens distintas', async () => {
  let mounts = 0;
  async function buildDistinctRefs(ref) {
    mounts++;
    return makeContextPacket({ ref });
  }
  const cached = memoizePacketByRef(buildDistinctRefs);

  const p1 = await cached('a/b#1');
  const p2 = await cached('a/b#2');

  assert.equal(mounts, 2);
  assert.notEqual(p1, p2);
  assert.equal(p1.ref, 'a/b#1');
  assert.equal(p2.ref, 'a/b#2');
});

test('memoizePacketByRef: expiração do TTL invalida a entrada', async () => {
  let mounts = 0;
  async function buildTtlExpiry(ref) {
    mounts++;
    return makeContextPacket({ ref });
  }
  const cached = memoizePacketByRef(buildTtlExpiry, { ttlMs: 10 });

  const p1 = await cached('acme/repo#2');
  await new Promise((resolve) => setTimeout(resolve, 30));
  const p2 = await cached('acme/repo#2');

  assert.equal(mounts, 2);
  assert.notEqual(p1, p2);
});

test('memoizePacketByRef: rejeição não fica cacheada — retry permitido', async () => {
  let calls = 0;
  async function buildRejectsOnce(ref) {
    calls++;
    if (calls === 1) throw new Error('boom');
    return makeContextPacket({ ref });
  }
  const cached = memoizePacketByRef(buildRejectsOnce);

  await assert.rejects(() => cached('acme/repo#3'), /boom/);
  const p2 = await cached('acme/repo#3');

  assert.equal(calls, 2);
  assert.equal(p2.ref, 'acme/repo#3');
});

test('memoizePacketByRef: fan-out concorrente compartilha a Promise em voo', async () => {
  let mounts = 0;
  async function buildConcurrentFanout(ref) {
    mounts++;
    return makeContextPacket({ ref });
  }
  const cached = memoizePacketByRef(buildConcurrentFanout);

  const [p1, p2, p3] = await Promise.all([
    cached('acme/repo#4'),
    cached('acme/repo#4'),
    cached('acme/repo#4'),
  ]);

  assert.equal(mounts, 1);
  assert.equal(p1, p2);
  assert.equal(p2, p3);
});

test('memoizePacketByRef: builder anônimo é rejeitado (fn.name compõe a chave do cache)', () => {
  assert.throws(() => memoizePacketByRef(async () => null), /NOMEADA/);
});

test('PACKET_CACHE_TTL_MS: contrato fixo em 30_000 ms', () => {
  assert.equal(PACKET_CACHE_TTL_MS, 30_000);
});

// ─── readContext (integração): fiação real via defaultGateway/execRESTAsync ──
//
// Réplica local de fakeJsonResponse/withMockedFetch de test/context-read.test.mjs
// (mesmo padrão, incluindo o guard de GITHUB_TOKEN e os clearCache() do TG-09).
// Este arquivo roda em processo próprio (node --test isola por arquivo), então
// não compartilha o Map do cache module-level com o outro arquivo de teste.

const _originalFetch = globalThis.fetch;

function fakeJsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null }, // sem Link header -> paginação encerra na 1a página
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}

/**
 * Roda `fn` com `globalThis.fetch` trocado por `fetchImpl` e GITHUB_TOKEN
 * garantido (evita spawn de `gh auth token`); limpa o cache de packet antes
 * e depois (isola de testes anteriores/seguintes que leem a mesma ref).
 * @param {(url: string) => Promise<object>} fetchImpl
 * @param {() => Promise<void>} fn
 */
async function withMockedFetch(fetchImpl, fn) {
  const originalToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = process.env.GITHUB_TOKEN || 'test-token-placeholder';
  globalThis.fetch = fetchImpl;
  clearCache();
  try {
    await fn();
  } finally {
    clearCache();
    globalThis.fetch = _originalFetch;
    if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalToken;
  }
}

test('readContext: caminho default (sem gateway) cacheia — 2 leituras da mesma ref = 2 fetches no total, não 4', async () => {
  let fetchCalls = 0;
  await withMockedFetch(
    async (url) => {
      fetchCalls++;
      const u = String(url);
      if (u.includes('/comments')) return fakeJsonResponse([]);
      return fakeJsonResponse({ body: 'corpo qualquer' });
    },
    async () => {
      const p1 = await readContext('acme/cache#1');
      const p2 = await readContext('acme/cache#1');

      // 1 GET issue + 1 GET comments no TOTAL — a 2a leitura serviu do cache
      assert.equal(fetchCalls, 2);
      assert.equal(p1, p2);
    },
  );
});

test('readContext: gateway injetado NUNCA cacheia', async () => {
  let fetchBodyCalls = 0;
  const gateway = {
    fetchBody: async () => {
      fetchBodyCalls++;
      return 'corpo';
    },
    fetchJournal: async () => [],
    fetchReviews: async () => [],
    fetchSpec: async () => [],
  };

  const p1 = await readContext('acme/cache#2', gateway);
  const p2 = await readContext('acme/cache#2', gateway);

  assert.equal(fetchBodyCalls, 2);
  assert.notEqual(p1, p2);
});

test('readContext: ref inválido segue rejeitando e não envenena o cache', async () => {
  await assert.rejects(() => readContext('nao-e-ref'), /ref inválido/);
  await assert.rejects(() => readContext('nao-e-ref'), /ref inválido/);
});

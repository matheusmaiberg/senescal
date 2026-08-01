/**
 * Testes do registry de providers (lib/providers.mjs) — puros, sem I/O.
 *
 * Asserts dinâmicos (não literais "3"): bundled tem no mínimo 3 providers
 * canônicos, mas o sistema é expansível via user-local TOML (providers-toml.mjs).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PROVIDERS,
  mergeProviders,
  resolveModel,
  resolveProvider,
  resolveProviders,
} from '../src/lib/providers.mjs';

test('registry expõe no mínimo 4 providers canônicos com baseUrl/apiKeyEnv', () => {
  // Assert dinâmico: bundled tem pelo menos anthropic, kimi-code, zai, qwen —
  // mas pode crescer via user-local TOML (providers-toml.mjs).
  const ids = Object.keys(PROVIDERS);
  assert.ok(ids.length >= 4, `bundled deve ter >= 4 providers, tinha ${ids.length}`);
  assert.ok(PROVIDERS.anthropic, 'anthropic presente');
  assert.ok(PROVIDERS['kimi-code'], 'kimi-code presente');
  assert.ok(PROVIDERS.zai, 'zai presente');
  assert.ok(PROVIDERS.qwen, 'qwen presente');
  assert.equal(PROVIDERS.anthropic.baseUrl, null); // oficial = endpoint default
  assert.equal(PROVIDERS['kimi-code'].baseUrl, 'https://api.kimi.com/coding');
  assert.equal(PROVIDERS.zai.baseUrl, 'https://api.z.ai/api/anthropic');
  assert.equal(PROVIDERS.zai.apiKeyEnv, 'ZAI_API_KEY');
  assert.equal(PROVIDERS.qwen.baseUrl, 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/apps/anthropic');
  assert.equal(PROVIDERS.qwen.apiKeyEnv, 'QWEN_API_KEY');
});

test('registry declara contextWindow por provider (null = auto no oficial)', () => {
  // Assert dinâmico: valida contextWindow só nos providers canônicos conhecidos.
  // Novos providers (via TOML) não precisam seguir o mesmo padrão.
  assert.equal(PROVIDERS.anthropic.contextWindow, null); // deixa o CC decidir (1M)
  assert.equal(PROVIDERS['kimi-code'].contextWindow, 256000);
  assert.equal(PROVIDERS.zai.contextWindow, 200000);
  assert.equal(PROVIDERS.qwen.contextWindow, 200000);
});

test('registry NUNCA contém segredo — só o nome da env var', () => {
  for (const [id, p] of Object.entries(PROVIDERS)) {
    assert.equal(typeof p.apiKeyEnv, 'string', `${id}.apiKeyEnv é string`);
    assert.match(p.apiKeyEnv, /^[A-Z_]+$/, `${id}.apiKeyEnv é NOME de env var`);
    assert.ok(!('apiKey' in p), `${id} não tem campo apiKey`);
  }
});

test('registry é frozen (imutável)', () => {
  assert.ok(Object.isFrozen(PROVIDERS));
  assert.throws(() => { PROVIDERS.novo = {}; }, TypeError);
});

test('resolveProvider retorna o provider e falha-loud em desconhecido', () => {
  assert.equal(resolveProvider('zai').apiKeyEnv, 'ZAI_API_KEY');
  assert.throws(() => resolveProvider('inexistente'), /Provider desconhecido/);
});

test('resolveModel mapeia alias→model e cai em default', () => {
  const zai = PROVIDERS.zai;
  assert.equal(resolveModel(zai, 'opus'), 'glm-5.2');
  assert.equal(resolveModel(zai, 'sonnet'), 'glm-4.7');
  assert.equal(resolveModel(zai, 'haiku'), 'glm-4.5-flash');
  assert.equal(resolveModel(zai, 'default'), 'glm-5.2');
  assert.equal(resolveModel(zai, undefined), 'glm-5.2'); // alias ausente → default
  // anthropic: aliases null = passthrough (modelo Claude nativo)
  assert.equal(resolveModel(PROVIDERS.anthropic, 'sonnet'), null);
});

test('resolveModel mapeia aliases do Qwen (opus=preview, sonnet=plus, haiku=flash)', () => {
  const qwen = PROVIDERS.qwen;
  assert.equal(resolveModel(qwen, 'opus'), 'qwen3.8-max-preview');
  assert.equal(resolveModel(qwen, 'sonnet'), 'qwen3.7-plus');
  assert.equal(resolveModel(qwen, 'haiku'), 'qwen3.6-flash');
  assert.equal(resolveModel(qwen, 'default'), 'qwen3.7-plus');
  assert.equal(resolveModel(qwen, undefined), 'qwen3.7-plus');
});

test('mergeProviders adiciona provider novo e sobrescreve tier sem redeclarar todos', () => {
  const merged = mergeProviders({
    zai: { models: { haiku: 'glm-4.5-air' } }, // só troca haiku
    meu: { protocol: 'anthropic', baseUrl: 'https://x', apiKeyEnv: 'MEU_KEY', models: { default: 'm1' } },
  });
  // haiku trocado, demais tiers preservados
  assert.equal(merged.zai.models.haiku, 'glm-4.5-air');
  assert.equal(merged.zai.models.sonnet, 'glm-4.7');
  // novo provider presente
  assert.equal(merged.meu.baseUrl, 'https://x');
  assert.equal(merged.meu.models.default, 'm1');
  // base default intacta
  assert.equal(merged.anthropic.baseUrl, null);
});

test('mergeProviders: override de provider NOVO sem apiKeyEnv throw com mensagem clara', () => {
  assert.throws(
    () => mergeProviders({ meu: { baseUrl: 'https://x' } }),
    /Provider "meu" missing\/invalid apiKeyEnv/
  );
});

test('mergeProviders: override sem models.default throw', () => {
  assert.throws(
    () => mergeProviders({ meu: { protocol: 'anthropic', baseUrl: 'https://x', apiKeyEnv: 'MEU_KEY' } }),
    /Provider "meu" missing models\.default/
  );
});

test('mergeProviders: override PARCIAL de provider existente é permitido (complementa)', () => {
  // zai já existe na base; override só troca models.haiku — os demais campos vêm da base
  const merged = mergeProviders({ zai: { models: { haiku: 'glm-4.5-air' } } });
  assert.equal(merged.zai.apiKeyEnv, 'ZAI_API_KEY'); // herdado da base
  assert.equal(merged.zai.models.haiku, 'glm-4.5-air');
  assert.equal(merged.zai.models.default, 'glm-5.2');
});

test('mergeProviders: providers canônicos passam na validação (sanity)', () => {
  // merge vazio = retorna base validada; não deve throw.
  // Assert dinâmico (>= 3) — não prender a contagem literal, pois providers
  // podem migrar para user-local TOML (feat/issue-324 remove qwen do bundled).
  const merged = mergeProviders();
  assert.ok(Object.keys(merged).length >= 3, `base deve ter >= 3 providers, tinha ${Object.keys(merged).length}`);
});

test('mergeProviders: baseUrl de tipo inválido (number) throw', () => {
  assert.throws(
    () => mergeProviders({ meu: { protocol: 'anthropic', baseUrl: 123, apiKeyEnv: 'MEU_KEY', models: { default: 'm1' } } }),
    /Provider "meu" baseUrl deve ser string\|null/
  );
});

test('mergeProviders: contextWindow de tipo inválido (string) throw', () => {
  assert.throws(
    () => mergeProviders({ meu: { protocol: 'anthropic', baseUrl: 'https://x', apiKeyEnv: 'MEU_KEY', contextWindow: '200k', models: { default: 'm1' } } }),
    /Provider "meu" contextWindow deve ser number\|null\|undefined/
  );
});

test('mergeProviders: override vazio de provider NOVO throw (falta tudo)', () => {
  assert.throws(
    () => mergeProviders({ vazio: {} }),
    /Provider "vazio" missing\/invalid apiKeyEnv/
  );
});

test('mergeProviders: override que quebra provider existente (remove apiKeyEnv) throw', () => {
  // override explícito com apiKeyEnv:undefined substitui o valor da base → inválido
  assert.throws(
    () => mergeProviders({ zai: { apiKeyEnv: undefined } }),
    /Provider "zai" missing\/invalid apiKeyEnv/
  );
});

test('resolveProviders monta cadeia completa: bundled → config → user-local', () => {
  // Sem config e sem user-local: retorna bundled puro.
  const base = resolveProviders();
  assert.ok(base.anthropic, 'anthropic presente');
  assert.ok(base['kimi-code'], 'kimi-code presente');
  assert.ok(base.zai, 'zai presente');
  assert.ok(base.qwen, 'qwen presente');

  // Com config override: config sobrescreve bundled.
  const withConfig = resolveProviders({
    agents: { providers: { zai: { models: { haiku: 'glm-4.5-air' } } } },
  });
  assert.equal(withConfig.zai.models.haiku, 'glm-4.5-air');
  assert.equal(withConfig.zai.models.sonnet, 'glm-4.7'); // preservado
});

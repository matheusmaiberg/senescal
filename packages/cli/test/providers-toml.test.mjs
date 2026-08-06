/**
 * Testes do auto-discovery de providers via TOML (lib/providers-toml.mjs).
 *
 * Usa diretórios temporários (mock fs) — não toca em ~/.prismanage real.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  loadUserProviders,
  validateProvider,
  providersTomlDir,
  clearProviderCache,
} from '../src/lib/providers-toml.mjs';
import { PROVIDERS, mergeProviders, resolveProviders } from '../src/lib/providers.mjs';

/** Helper: cria um home temporário com providers/*.toml */
function makeTempHomeSync(files = {}) {
  const home = mkdtempSync(join(tmpdir(), 'prismanage-providers-test-'));
  const dir = join(home, '.prismanage', 'providers');
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content);
  }
  return home;
}

test('providersTomlDir resolve ~/.prismanage/providers', () => {
  const dir = providersTomlDir('/fake-home');
  assert.match(dir, /[/\\]\.prismanage[/\\]providers$/);
  assert.ok(dir.includes('fake-home'));
});

test('validateProvider rejeita TOML sem apiKeyEnv', () => {
  const errs = validateProvider('foo', { models: { default: 'm1' } });
  assert.ok(errs.length > 0, 'deve ter erros');
  assert.ok(errs.some((e) => /apiKeyEnv/.test(e)));
});

test('validateProvider rejeita apiKeyEnv fora do padrao (regex)', () => {
  const errs = validateProvider('foo', { apiKeyEnv: 'my_key', models: { default: 'm1' } });
  assert.ok(errs.some((e) => /apiKeyEnv/.test(e)));
});

test('validateProvider rejeita TOML sem models.default', () => {
  const errs = validateProvider('foo', { apiKeyEnv: 'FOO_KEY' });
  assert.ok(errs.some((e) => /models\.default/.test(e)));
});

test('validateProvider aceita provider minimo valido', () => {
  const errs = validateProvider('foo', { apiKeyEnv: 'FOO_KEY', models: { default: 'foo-model' } });
  assert.deepEqual(errs, []);
});

test('validateProvider aceita provider completo', () => {
  const errs = validateProvider('foo', {
    protocol: 'anthropic',
    baseUrl: 'https://example.com',
    apiKeyEnv: 'FOO_KEY',
    contextWindow: 100000,
    models: { opus: 'o1', sonnet: 's1', haiku: 'h1', default: 'd1' },
  });
  assert.deepEqual(errs, []);
});

test('loadUserProviders retorna {} quando diretorio nao existe', () => {
  clearProviderCache();
  const home = mkdtempSync(join(tmpdir(), 'prismanage-empty-home-'));
  const result = loadUserProviders({ home, force: true });
  assert.deepEqual(result, {});
  rmSync(home, { recursive: true, force: true });
});

test('loadUserProviders carrega TOML valido e normaliza shape', () => {
  clearProviderCache();
  const home = makeTempHomeSync({
    'qwen.toml': [
      'protocol = "anthropic"',
      'baseUrl = "https://dashscope.aliyuncs.com/compatible-mode/v1"',
      'apiKeyEnv = "QWEN_API_KEY"',
      'contextWindow = 200000',
      '',
      '[models]',
      'opus = "qwen-max"',
      'sonnet = "qwen-plus"',
      'haiku = "qwen-turbo"',
      'default = "qwen-max"',
    ].join('\n'),
  });

  const result = loadUserProviders({ home, force: true });
  assert.ok(result.qwen, 'provider qwen carregado');
  assert.equal(result.qwen.protocol, 'anthropic');
  assert.equal(result.qwen.baseUrl, 'https://dashscope.aliyuncs.com/compatible-mode/v1');
  assert.equal(result.qwen.apiKeyEnv, 'QWEN_API_KEY');
  assert.equal(result.qwen.contextWindow, 200000);
  assert.equal(result.qwen.models.opus, 'qwen-max');
  assert.equal(result.qwen.models.default, 'qwen-max');
  assert.ok('haiku' in result.qwen.models);
  rmSync(home, { recursive: true, force: true });
});

test('loadUserProviders ignora TOML invalido (warning + skip)', () => {
  clearProviderCache();
  const home = makeTempHomeSync({
    'bad.toml': [
      'protocol = "anthropic"',
      '[models]',
      'default = "m1"',
    ].join('\n'),
    'good.toml': [
      'apiKeyEnv = "GOOD_KEY"',
      '[models]',
      'default = "g1"',
    ].join('\n'),
  });

  const origErr = console.error;
  const warnings = [];
  console.error = (...args) => warnings.push(args.join(' '));
  try {
    const result = loadUserProviders({ home, force: true });
    assert.ok(!result.bad, 'bad pulado');
    assert.ok(result.good, 'good carregado');
    assert.equal(result.good.apiKeyEnv, 'GOOD_KEY');
    assert.ok(warnings.some((w) => /bad\.toml/.test(w)), 'warning menciona bad.toml');
  } finally {
    console.error = origErr;
  }
  rmSync(home, { recursive: true, force: true });
});

test('loadUserProviders ignora arquivos nao-TOML', () => {
  clearProviderCache();
  const home = makeTempHomeSync({
    'README.md': '# providers',
    'good.toml': [
      'apiKeyEnv = "G_KEY"',
      '[models]',
      'default = "g1"',
    ].join('\n'),
  });

  const result = loadUserProviders({ home, force: true });
  assert.ok(!result.README, 'README ignorado');
  assert.ok(result.good, 'good carregado');
  rmSync(home, { recursive: true, force: true });
});

test('override chain: user-local TOML > config > bundled', () => {
  clearProviderCache();
  const home = makeTempHomeSync({
    'zai.toml': [
      'protocol = "anthropic"',
      'baseUrl = "https://api.z.ai/api/anthropic"',
      'apiKeyEnv = "ZAI_API_KEY"',
      'contextWindow = 200000',
      '[models]',
      'opus = "glm-5.2"',
      'sonnet = "glm-4.7"',
      'haiku = "glm-4.5-user"',
      'default = "glm-5.2"',
    ].join('\n'),
  });

  const userLocal = loadUserProviders({ home, force: true });
  const config = { agents: { providers: { zai: { models: { haiku: 'glm-4.5-config' } } } } };

  // Chain: bundled -> config -> user-local
  const withConfig = mergeProviders(config.agents.providers, PROVIDERS);
  const final = mergeProviders(userLocal, withConfig);

  // user-local vence
  assert.equal(final.zai.models.haiku, 'glm-4.5-user');
  // config vence sobre bundled (mas perde pra user-local)
  assert.equal(withConfig.zai.models.haiku, 'glm-4.5-config');
  // bundled intacto
  assert.equal(PROVIDERS.zai.models.haiku, 'glm-4.5-flash');

  rmSync(home, { recursive: true, force: true });
});

test('user-local NUNCA contem segredo — so nome da env var', () => {
  clearProviderCache();
  const home = makeTempHomeSync({
    'my.toml': [
      'apiKeyEnv = "MY_KEY"',
      '[models]',
      'default = "m1"',
    ].join('\n'),
  });

  const result = loadUserProviders({ home, force: true });
  for (const [id, p] of Object.entries(result)) {
    assert.equal(typeof p.apiKeyEnv, 'string', `${id}.apiKeyEnv e string`);
    assert.match(p.apiKeyEnv, /^[A-Z_]+$/, `${id}.apiKeyEnv e NOME de env var`);
    assert.ok(!('apiKey' in p), `${id} nao tem campo apiKey`);
  }
  rmSync(home, { recursive: true, force: true });
});

test('resolveProviders integra user-local + config + bundled', () => {
  clearProviderCache();
  const result = resolveProviders();
  assert.ok(result.anthropic, 'anthropic presente');
  assert.ok(result['kimi-code'], 'kimi-code presente');
  assert.ok(result.zai, 'zai presente');
  assert.ok(result.qwen, 'qwen presente');
});

test('loadUserProviders via FsPort mock (zero toque em disco) — desacoplamento §2.4', () => {
  clearProviderCache();
  // Adapter mock: fs em memória, sem tocar no filesystem real.
  // Prova que loadUserProviders depende do contrato FsPort, não de node:fs direto.
  // Normaliza paths (backslash no Windows, slash no POSIX) para comparação.
  const normalize = (p) => p.replace(/\\/g, '/');
  const fakeFiles = {
    '/fake/.prismanage/providers/mock.toml': [
      'protocol = "anthropic"',
      'baseUrl = "https://mock.example.com"',
      'apiKeyEnv = "MOCK_KEY"',
      'contextWindow = 100000',
      '[models]',
      'opus = "mock-opus"',
      'sonnet = "mock-sonnet"',
      'haiku = "mock-haiku"',
      'default = "mock-default"',
    ].join('\n'),
  };
  /** @type {import('../src/lib/providers-toml.mjs').FsPort} */
  const mockFs = {
    existsSync: (p) => {
      const n = normalize(p);
      return n === '/fake/.prismanage/providers' || n === '/fake/.prismanage';
    },
    readdirSync: (p) => (normalize(p) === '/fake/.prismanage/providers' ? ['mock.toml'] : []),
    readFileSync: (p) => {
      const key = normalize(p);
      if (key in fakeFiles) return fakeFiles[key];
      throw new Error(`ENOENT: ${p}`);
    },
  };

  const result = loadUserProviders({ home: '/fake', force: true, fs: mockFs });
  assert.ok(result.mock, 'provider mock carregado via FsPort');
  assert.equal(result.mock.apiKeyEnv, 'MOCK_KEY');
  assert.equal(result.mock.baseUrl, 'https://mock.example.com');
  assert.equal(result.mock.contextWindow, 100000);
  assert.equal(result.mock.models.default, 'mock-default');
  assert.equal(result.mock.protocol, 'anthropic');
});

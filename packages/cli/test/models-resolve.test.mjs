/**
 * Testes do resolver (lib/models.mjs) — herméticos.
 *
 * (a) Puros: resolveRoleModel/resolveSessionEnv com `config` inline e `env` fake.
 * (b) Integração com loader: escreve .prismanage/config.json em tmp, isola via
 *     PRISMANAGE_ROOT, e valida que loadManageConfig() carrega defaultProvider +
 *     overrides de providers.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig, loadManageConfig } from '../src/lib/manage-config.mjs';
import {
  getRoleAlias,
  listProviderModelIds,
  listProviders,
  resolveDefaultProvider,
  resolveRoleModel,
  resolveSessionEnv,
} from '../src/lib/models.mjs';

// ── (a) Puros ────────────────────────────────────────────────────────────────

test('getRoleAlias: nenhum papel pina alias (todos null → herda a sessão)', () => {
  assert.equal(getRoleAlias('implementor'), null);
  assert.equal(getRoleAlias('spec-planner'), null);
  assert.equal(getRoleAlias('pr-reviewer'), null);
  assert.equal(getRoleAlias('orquestrador'), null);
  assert.equal(getRoleAlias('papel-inexistente'), null);
});

test('resolveDefaultProvider defaulta para anthropic e lê de config', () => {
  assert.equal(resolveDefaultProvider({}), 'anthropic');
  assert.equal(resolveDefaultProvider({ agents: { defaultProvider: 'zai' } }), 'zai');
});

test('resolveRoleModel: anthropic default → sem alias (herda; model null)', () => {
  const r = resolveRoleModel('implementor', { config: {}, env: {} });
  assert.equal(r.providerId, 'anthropic');
  assert.equal(r.alias, null); // papel não pina modelo → herda a sessão
  assert.equal(r.model, null); // passthrough Claude nativo
  assert.equal(r.baseUrl, null);
  assert.equal(r.apiKeyEnv, 'ANTHROPIC_API_KEY');
  assert.equal(r.apiKey, null);
});

test('resolveRoleModel: defaultProvider zai → papel herda (model null), provider aplicado', () => {
  const cfg = { agents: { defaultProvider: 'zai' } };
  const env = { ZAI_API_KEY: 'segredo-123' };
  const impl = resolveRoleModel('implementor', { config: cfg, env });
  assert.equal(impl.providerId, 'zai');
  assert.equal(impl.alias, null);  // nenhum papel pina alias
  assert.equal(impl.model, null);  // sem pin ⇒ herda a sessão (ANTHROPIC_MODEL)
  assert.equal(impl.apiKey, 'segredo-123');
  assert.equal(impl.baseUrl, 'https://api.z.ai/api/anthropic');

  const rev = resolveRoleModel('pr-reviewer', { config: cfg, env });
  assert.equal(rev.model, null);
});

test('resolveRoleModel: Modo A ignora persona.provider, mas honra persona.model', () => {
  const cfg = {
    agents: {
      defaultProvider: 'anthropic',
      personas: {
        implementor: { provider: 'kimi-code', model: 'kimi-for-coding' },
      },
    },
  };
  const r = resolveRoleModel('implementor', { config: cfg, env: {} });
  assert.equal(r.providerId, 'anthropic');          // sessão usa defaultProvider (Modo A)
  assert.equal(r.requestedProvider, 'kimi-code');   // pedido do papel registrado
  assert.equal(r.providerOverrideIgnored, true);    // sinalizado p/ warning
  assert.equal(r.model, 'kimi-for-coding');         // model override é honrado
  assert.equal(r.alias, null);
});

test('resolveRoleModel: providerOverrideIgnored=false quando persona.provider===defaultProvider', () => {
  const cfg = { agents: { defaultProvider: 'zai', personas: { implementor: { provider: 'zai' } } } };
  const r = resolveRoleModel('implementor', { config: cfg, env: {} });
  assert.equal(r.providerOverrideIgnored, false);
  assert.equal(r.providerId, 'zai');
});

test('resolveRoleModel: papel sem alias e sem model ⇒ model null (não inventa default)', () => {
  const r = resolveRoleModel('humano', { config: { agents: { defaultProvider: 'zai' } }, env: {} });
  assert.equal(r.model, null);
  assert.equal(r.alias, null);
});

test('resolveSessionEnv: anthropic oficial NÃO emite ANTHROPIC_BASE_URL', () => {
  const out = resolveSessionEnv('anthropic', { config: {}, env: {} });
  assert.ok(!('ANTHROPIC_BASE_URL' in out));
  assert.ok(!('ANTHROPIC_AUTH_TOKEN' in out)); // sem key no env → não emite
  // contextWindow null ⇒ não emite AUTO_COMPACT_WINDOW (deixa o CC decidir, 1M)
  assert.ok(!('CLAUDE_CODE_AUTO_COMPACT_WINDOW' in out));
  assert.equal(out.CLAUDE_CODE_SUBAGENT_MODEL, 'inherit');
});

test('resolveSessionEnv: zai emite baseUrl + tiers + token + janela (em memória)', () => {
  const env = { ZAI_API_KEY: 'segredo-xyz' };
  const out = resolveSessionEnv('zai', { config: {}, env });
  assert.equal(out.ANTHROPIC_BASE_URL, 'https://api.z.ai/api/anthropic');
  assert.equal(out.ANTHROPIC_AUTH_TOKEN, 'segredo-xyz');
  assert.equal(out.ANTHROPIC_DEFAULT_OPUS_MODEL, 'glm-5.2');
  assert.equal(out.ANTHROPIC_DEFAULT_SONNET_MODEL, 'glm-4.7');
  assert.equal(out.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'glm-4.5-flash');
  assert.equal(out.ANTHROPIC_MODEL, 'glm-5.2');
  assert.equal(out.CLAUDE_CODE_AUTO_COMPACT_WINDOW, '200000'); // string, janela do default
  assert.equal(out.CLAUDE_CODE_SUBAGENT_MODEL, 'inherit');
});

test('resolveSessionEnv: kimi-code emite AUTO_COMPACT_WINDOW=256000', () => {
  const out = resolveSessionEnv('kimi-code', { config: {}, env: { KIMI_API_KEY: 'k' } });
  assert.equal(out.ANTHROPIC_MODEL, 'kimi-for-coding');
  assert.equal(out.CLAUDE_CODE_AUTO_COMPACT_WINDOW, '256000');
});

test('resolveSessionEnv: contextWindow é overridável via agents.providers', () => {
  const cfg = { agents: { providers: { zai: { contextWindow: 128000 } } } };
  const out = resolveSessionEnv('zai', { config: cfg, env: { ZAI_API_KEY: 'k' } });
  assert.equal(out.CLAUDE_CODE_AUTO_COMPACT_WINDOW, '128000');
});

test('resolveSessionEnv: contextWindow=0 é emitido como "0" (não confundir com null)', () => {
  const cfg = { agents: { providers: { meu: { protocol: 'anthropic', baseUrl: 'https://x', apiKeyEnv: 'MEU_KEY', contextWindow: 0, models: { default: 'm1' } } } } };
  const out = resolveSessionEnv('meu', { config: cfg, env: {} });
  assert.equal(out.CLAUDE_CODE_AUTO_COMPACT_WINDOW, '0');
});

test('resolveSessionEnv: contextWindow=null (override) NÃO emite AUTO_COMPACT_WINDOW', () => {
  const cfg = { agents: { providers: { zai: { contextWindow: null } } } };
  const out = resolveSessionEnv('zai', { config: cfg, env: { ZAI_API_KEY: 'k' } });
  assert.ok(!('CLAUDE_CODE_AUTO_COMPACT_WINDOW' in out));
});

test('resolveSessionEnv: provider desconhecido falha-loud', () => {
  assert.throws(() => resolveSessionEnv('nao-existe', { config: {}, env: {} }), /Provider desconhecido/);
});

test('resolveRoleModel: persona.model bypassa validação do provider (documentado, #320)', () => {
  // Cenário da issue #320: persona quer qwen mas provider é anthropic.
  // Resolver NÃO throw — bypass documentado. Diagnóstico (agent check) avisa.
  const cfg = {
    agents: {
      defaultProvider: 'anthropic',
      personas: { orquestrador: { model: 'qwen3.7-plus' } },
    },
  };
  const r = resolveRoleModel('orquestrador', { config: cfg, env: {} });
  assert.equal(r.model, 'qwen3.7-plus'); // bypass — passa direto, sem validação
  assert.equal(r.providerId, 'anthropic');
  assert.equal(r.alias, null); // model explícito ⇒ alias=null
});

test('listProviderModelIds: enumera valores não-null de provider.models', () => {
  const ids = listProviderModelIds({ models: { opus: 'a', sonnet: 'b', default: null } });
  assert.deepEqual([...ids].sort(), ['a', 'b']);
  // Caso edge: provider sem models ⇒ Set vazio (não throw)
  const empty = listProviderModelIds({ models: {} });
  assert.equal(empty.size, 0);
  // Caso edge: provider nulo/indefinido ⇒ Set vazio (tolerante)
  const tolerant = listProviderModelIds(null);
  assert.equal(tolerant.size, 0);
});

// ── (b) Integração com loader (hermética) ────────────────────────────────────

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

function withRoot(root, fn) {
  const prev = process.env.PRISMANAGE_ROOT;
  resetProjectRootCache();
  invalidateManageConfig();
  if (root === undefined) delete process.env.PRISMANAGE_ROOT;
  else process.env.PRISMANAGE_ROOT = root;
  try {
    return fn();
  } finally {
    resetProjectRootCache();
    invalidateManageConfig();
    if (prev === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = prev;
  }
}

test('loader carrega agents.defaultProvider + override de providers (PRISMANAGE_ROOT)', () => {
  const dir = tmpDir('prismanage-providers-');
  const cfgDir = nodePath.join(dir, '.prismanage');
  fsSync.mkdirSync(cfgDir, { recursive: true });
  fsSync.writeFileSync(
    nodePath.join(cfgDir, 'config.json'),
    JSON.stringify({
      agents: {
        defaultProvider: 'meu',
        providers: {
          meu: { protocol: 'anthropic', baseUrl: 'https://meu.api', apiKeyEnv: 'MEU_KEY', models: { default: 'm1' } },
        },
      },
    }),
    'utf8',
  );

  withRoot(dir, () => {
    const config = loadManageConfig();
    assert.equal(resolveDefaultProvider(config), 'meu');
    const providers = listProviders(config);
    assert.equal(providers.meu.baseUrl, 'https://meu.api');
    // canônicos continuam presentes
    assert.equal(providers.anthropic.baseUrl, null);
    assert.equal(providers.zai.apiKeyEnv, 'ZAI_API_KEY');
  });
});

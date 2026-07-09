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
  listProviders,
  resolveDefaultProvider,
  resolveRoleModel,
  resolveSessionEnv,
} from '../src/lib/models.mjs';

// ── (a) Puros ────────────────────────────────────────────────────────────────

test('getRoleAlias mapeia papel→alias (actors) e null para desconhecido', () => {
  assert.equal(getRoleAlias('implementor'), 'sonnet');
  assert.equal(getRoleAlias('spec-planner'), 'fable');
  assert.equal(getRoleAlias('pr-reviewer'), 'opus');
  assert.equal(getRoleAlias('orquestrador'), 'fable');
  assert.equal(getRoleAlias('papel-inexistente'), null);
});

test('resolveDefaultProvider defaulta para anthropic e lê de config', () => {
  assert.equal(resolveDefaultProvider({}), 'anthropic');
  assert.equal(resolveDefaultProvider({ agents: { defaultProvider: 'zai' } }), 'zai');
});

test('resolveRoleModel: anthropic default → alias nativo (model null)', () => {
  const r = resolveRoleModel('implementor', { config: {}, env: {} });
  assert.equal(r.providerId, 'anthropic');
  assert.equal(r.alias, 'sonnet');
  assert.equal(r.model, null); // passthrough Claude nativo
  assert.equal(r.baseUrl, null);
  assert.equal(r.apiKeyEnv, 'ANTHROPIC_API_KEY');
  assert.equal(r.apiKey, null);
});

test('resolveRoleModel: defaultProvider zai → modelo do tier do papel', () => {
  const cfg = { agents: { defaultProvider: 'zai' } };
  const env = { ZAI_API_KEY: 'segredo-123' };
  const impl = resolveRoleModel('implementor', { config: cfg, env });
  assert.equal(impl.providerId, 'zai');
  assert.equal(impl.model, 'glm-4.7'); // sonnet → glm-4.7
  assert.equal(impl.apiKey, 'segredo-123');
  assert.equal(impl.baseUrl, 'https://api.z.ai/api/anthropic');

  const rev = resolveRoleModel('pr-reviewer', { config: cfg, env });
  assert.equal(rev.model, 'glm-5.2'); // opus → glm-5.2
});

test('resolveRoleModel: persona.provider/model sobrescrevem default', () => {
  const cfg = {
    agents: {
      defaultProvider: 'anthropic',
      personas: {
        implementor: { provider: 'kimi-code', model: 'kimi-for-coding' },
      },
    },
  };
  const r = resolveRoleModel('implementor', { config: cfg, env: {} });
  assert.equal(r.providerId, 'kimi-code');
  assert.equal(r.model, 'kimi-for-coding'); // model explícito bypassa alias
  assert.equal(r.alias, null); // model explícito ⇒ alias não se aplica
});

test('resolveSessionEnv: anthropic oficial NÃO emite ANTHROPIC_BASE_URL', () => {
  const out = resolveSessionEnv('anthropic', { config: {}, env: {} });
  assert.ok(!('ANTHROPIC_BASE_URL' in out));
  assert.ok(!('ANTHROPIC_AUTH_TOKEN' in out)); // sem key no env → não emite
  assert.equal(out.CLAUDE_CODE_SUBAGENT_MODEL, 'inherit');
});

test('resolveSessionEnv: zai emite baseUrl + tiers + token (em memória)', () => {
  const env = { ZAI_API_KEY: 'segredo-xyz' };
  const out = resolveSessionEnv('zai', { config: {}, env });
  assert.equal(out.ANTHROPIC_BASE_URL, 'https://api.z.ai/api/anthropic');
  assert.equal(out.ANTHROPIC_AUTH_TOKEN, 'segredo-xyz');
  assert.equal(out.ANTHROPIC_DEFAULT_FABLE_MODEL, 'glm-5.2');
  assert.equal(out.ANTHROPIC_DEFAULT_OPUS_MODEL, 'glm-5.2');
  assert.equal(out.ANTHROPIC_DEFAULT_SONNET_MODEL, 'glm-4.7');
  assert.equal(out.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'glm-4.5-flash');
  assert.equal(out.ANTHROPIC_MODEL, 'glm-5.2');
  assert.equal(out.CLAUDE_CODE_SUBAGENT_MODEL, 'inherit');
});

test('resolveSessionEnv: provider desconhecido falha-loud', () => {
  assert.throws(() => resolveSessionEnv('nao-existe', { config: {}, env: {} }), /Provider desconhecido/);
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

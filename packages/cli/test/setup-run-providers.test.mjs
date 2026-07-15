/**
 * test/setup-run-providers.test.mjs — setup/run/providers.mjs
 *
 * Cobre as invariantes críticas do plugin de I/O (que os resolvers puros não
 * alcançam):
 *   (a) SEGREDO nunca vai para disco (active.json nem settings.json).
 *   (b) Troca de provider refresca chaves gerenciadas e remove as stale (item 2).
 *   (c) Chaves do usuário (fora de MANAGED) são preservadas.
 *   (d) dry-run não escreve nada.
 *   (e) provider inválido → ok:false (fail-loud).
 *
 * Hermético: tmpDir + PRISMANAGE_ROOT + ctx fake no contrato público run(ctx).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';
import providersPlugin from '../src/setup/run/providers.mjs';

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}
function writeCanonical(dir, obj = {}) {
  const d = nodePath.join(dir, '.prismanage');
  fsSync.mkdirSync(d, { recursive: true });
  fsSync.writeFileSync(nodePath.join(d, 'config.json'), JSON.stringify(obj), 'utf8');
}
async function withRoot(root, fn) {
  const prev = process.env.PRISMANAGE_ROOT;
  resetProjectRootCache(); invalidateManageConfig();
  process.env.PRISMANAGE_ROOT = root;
  try { return await fn(); }
  finally {
    resetProjectRootCache(); invalidateManageConfig();
    if (prev === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = prev;
  }
}
function ctx(root, { provider, dryRun = false, env = {} } = {}) {
  return {
    log: { info() {}, warn() {}, success() {}, error() {} },
    paths: { root },
    args: { dryRun, flags: { provider } },
    env,
  };
}
function readJson(p) { return JSON.parse(fsSync.readFileSync(p, 'utf8')); }
/** Conta ocorrências de `needle` em todos os arquivos sob `dir`. */
function grepCount(dir, needle) {
  let n = 0;
  if (!fsSync.existsSync(dir)) return 0;
  for (const e of fsSync.readdirSync(dir, { withFileTypes: true })) {
    const f = nodePath.join(dir, e.name);
    if (e.isDirectory()) n += grepCount(f, needle);
    else if (fsSync.readFileSync(f, 'utf8').includes(needle)) n++;
  }
  return n;
}

test('(a) segredo NUNCA vai para active.json nem settings.json', async () => {
  const dir = tmpDir('srp-secret-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' }, agents: { defaultProvider: 'zai' } });
    await withRoot(dir, async () => {
      const r = await providersPlugin.run(ctx(dir, { provider: 'zai', env: { ZAI_API_KEY: 'SEGREDO-TESTE' } }));
      assert.equal(r.ok, true);
      const settings = readJson(nodePath.join(dir, '.claude', 'settings.json'));
      assert.equal(settings.env.ANTHROPIC_BASE_URL, 'https://api.z.ai/api/anthropic');
      assert.ok(!('ANTHROPIC_AUTH_TOKEN' in settings.env), 'sem AUTH_TOKEN no settings');
      assert.ok(!('ANTHROPIC_API_KEY' in settings.env), 'sem API_KEY no settings');
      const active = readJson(nodePath.join(dir, '.claude', 'providers', 'active.json'));
      assert.equal(active.apiKeyEnv, 'ZAI_API_KEY'); // só o NOME
      assert.ok(!('apiKey' in active), 'active.json sem campo apiKey');
      assert.equal(grepCount(nodePath.join(dir, '.claude'), 'SEGREDO-TESTE'), 0, 'segredo fora do disco');
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(b) troca de provider refresca gerenciadas e REMOVE stale (sem --overwrite)', async () => {
  const dir = tmpDir('srp-switch-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' }, agents: { defaultProvider: 'zai' } });
    await withRoot(dir, async () => {
      await providersPlugin.run(ctx(dir, { provider: 'zai', env: { ZAI_API_KEY: 'k' } }));
      let s = readJson(nodePath.join(dir, '.claude', 'settings.json'));
      assert.equal(s.env.ANTHROPIC_BASE_URL, 'https://api.z.ai/api/anthropic');
      assert.equal(s.env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'glm-4.7');
      assert.equal(s.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, '200000'); // janela do zai

      // zai → anthropic: anthropic não emite baseUrl/models/janela ⇒ REMOVIDAS
      await providersPlugin.run(ctx(dir, { provider: 'anthropic', env: {} }));
      s = readJson(nodePath.join(dir, '.claude', 'settings.json'));
      assert.ok(!('ANTHROPIC_BASE_URL' in s.env), 'baseUrl removida (stale)');
      assert.ok(!('ANTHROPIC_DEFAULT_SONNET_MODEL' in s.env), 'tier removido (stale)');
      assert.ok(!('CLAUDE_CODE_AUTO_COMPACT_WINDOW' in s.env), 'janela removida (stale)');
      assert.equal(s.env.CLAUDE_CODE_SUBAGENT_MODEL, 'inherit'); // permanece
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(c) chave do usuário (fora de MANAGED) é preservada', async () => {
  const dir = tmpDir('srp-userkey-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' }, agents: { defaultProvider: 'zai' } });
    const sp = nodePath.join(dir, '.claude', 'settings.json');
    fsSync.mkdirSync(nodePath.dirname(sp), { recursive: true });
    fsSync.writeFileSync(sp, JSON.stringify({ env: { MY_CUSTOM: 'x' } }), 'utf8');
    await withRoot(dir, async () => {
      await providersPlugin.run(ctx(dir, { provider: 'zai', env: { ZAI_API_KEY: 'k' } }));
      const s = readJson(sp);
      assert.equal(s.env.MY_CUSTOM, 'x', 'chave do usuário preservada');
      assert.equal(s.env.ANTHROPIC_BASE_URL, 'https://api.z.ai/api/anthropic');
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(d) dry-run não escreve nada', async () => {
  const dir = tmpDir('srp-dry-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' }, agents: { defaultProvider: 'zai' } });
    await withRoot(dir, async () => {
      const r = await providersPlugin.run(ctx(dir, { provider: 'zai', dryRun: true, env: { ZAI_API_KEY: 'k' } }));
      assert.equal(r.ok, true);
      assert.equal(r.dry_run, true);
      assert.ok(!fsSync.existsSync(nodePath.join(dir, '.claude')), 'nenhum arquivo escrito');
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('(e) provider inválido → ok:false (fail-loud)', async () => {
  const dir = tmpDir('srp-bad-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' }, agents: { defaultProvider: 'nao-existe' } });
    await withRoot(dir, async () => {
      const r = await providersPlugin.run(ctx(dir, { env: {} }));
      assert.equal(r.ok, false);
      assert.match(r.message, /Provider desconhecido/);
    });
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

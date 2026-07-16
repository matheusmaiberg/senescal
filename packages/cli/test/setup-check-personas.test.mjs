/**
 * test/setup-check-personas.test.mjs — setup/check/personas.mjs
 *
 * Foco: comportamento fail-soft. A checagem de existência da conta no GitHub
 * (rede) NUNCA deve virar `ok:false` sozinha — só warn. `ok:false` só quando
 * o token realmente está ausente/mal configurado (invariante testável sem
 * depender de rede real).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';
import personasCheckPlugin from '../src/setup/check/personas.mjs';

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

function writeCanonical(dir, obj = {}) {
  const prismanageDir = nodePath.join(dir, '.prismanage');
  fsSync.mkdirSync(prismanageDir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(prismanageDir, 'config.json'), JSON.stringify(obj), 'utf8');
}

async function withIsolatedEnv(root, fn) {
  const originalRoot = process.env.PRISMANAGE_ROOT;
  resetProjectRootCache();
  invalidateManageConfig();
  if (root !== undefined) process.env.PRISMANAGE_ROOT = root;
  else delete process.env.PRISMANAGE_ROOT;
  try {
    return await fn();
  } finally {
    if (originalRoot === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = originalRoot;
    resetProjectRootCache();
    invalidateManageConfig();
  }
}

function withEnvVar(key, value, fn) {
  const original = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try { return fn(); } finally {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
}

test('setup check personas: sem agents.personas — ok:true, mensagem de single-identity', async () => {
  const dir = tmpDir('scp-empty-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withIsolatedEnv(dir, async () => {
      const result = await personasCheckPlugin.run();
      assert.equal(result.ok, true);
      assert.match(result.message, /single-identity/);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('setup check personas: 1 persona leve — ok:true, detail contém "leve (sem conta própria)"', async () => {
  const dir = tmpDir('scp-leve-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Fernanda' } } },
    });
    await withIsolatedEnv(dir, async () => {
      const result = await personasCheckPlugin.run();
      assert.equal(result.ok, true);
      assert.ok(result.details.some(d => d.includes('leve (sem conta própria)') && d.includes('Fernanda')));
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('setup check personas: token ausente — ok:false (não depende de rede)', async () => {
  const dir = tmpDir('scp-missing-token-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Beatriz', githubLogin: 'conta-fake-inexistente-xyz', tokenEnv: 'PRISMANAGE_TEST_SCP_MISSING' } } },
    });
    await withIsolatedEnv(dir, async () => {
      await withEnvVar('PRISMANAGE_TEST_SCP_MISSING', undefined, async () => {
        const result = await personasCheckPlugin.run();
        assert.equal(result.ok, false);
      });
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('setup check personas: token presente — a checagem de rede (login) nunca vira ok:false sozinha', async () => {
  const dir = tmpDir('scp-network-fail-soft-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      // login propositalmente inválido/inexistente — a chamada gh api vai falhar
      // (404 ou erro de rede/auth); o plugin deve tratar como warn, não bad.
      agents: { personas: { 'pr-reviewer': { name: 'Beatriz', githubLogin: 'conta-fake-inexistente-xyz-123', tokenEnv: 'PRISMANAGE_TEST_SCP_PRESENT' } } },
    });
    await withIsolatedEnv(dir, async () => {
      await withEnvVar('PRISMANAGE_TEST_SCP_PRESENT', 'ghp_fake', async () => {
        const result = await personasCheckPlugin.run();
        // Token está presente → nenhum "bad" de token. A falha da checagem de
        // login (rede) é warn — não deve derrubar ok para false.
        assert.equal(result.ok, true, `esperava ok:true (falha de rede é warn, não bad); details: ${JSON.stringify(result.details)}`);
      });
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

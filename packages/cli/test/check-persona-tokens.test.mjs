/**
 * test/check-persona-tokens.test.mjs — lib/tokens.mjs::checkPersonaTokens()
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';
import { checkPersonaTokens } from '../src/lib/tokens.mjs';

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

function writeCanonical(dir, obj = {}) {
  const prismanageDir = nodePath.join(dir, '.prismanage');
  fsSync.mkdirSync(prismanageDir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(prismanageDir, 'config.json'), JSON.stringify(obj), 'utf8');
}

function withIsolatedEnv(root, fn) {
  const originalRoot = process.env.PRISMANAGE_ROOT;
  resetProjectRootCache();
  invalidateManageConfig();
  if (root !== undefined) process.env.PRISMANAGE_ROOT = root;
  else delete process.env.PRISMANAGE_ROOT;
  try {
    return fn();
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

test('checkPersonaTokens: sem agents.personas — 1 item optional:true, ok:true', () => {
  const dir = tmpDir('cpt-empty-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    withIsolatedEnv(dir, () => {
      const results = checkPersonaTokens();
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, true);
      assert.equal(results[0].optional, true);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkPersonaTokens: persona leve (só name) — ok:true, optional:true, detail contém "persona leve"', () => {
  const dir = tmpDir('cpt-leve-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Daniela' } } },
    });
    withIsolatedEnv(dir, () => {
      const results = checkPersonaTokens();
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, true);
      assert.equal(results[0].optional, true);
      assert.ok(results[0].detail.includes('persona leve'));
      assert.ok(results[0].detail.includes('Daniela'));
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkPersonaTokens: persona com tokenEnv sem githubLogin — ok:false citando githubLogin', () => {
  const dir = tmpDir('cpt-tokenv-sem-login-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Eduardo', tokenEnv: 'PRISMANAGE_TEST_CPT_EDUARDO' } } },
    });
    withIsolatedEnv(dir, () => {
      const results = checkPersonaTokens();
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, false);
      assert.ok(results[0].detail.includes('githubLogin'));
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkPersonaTokens: persona sem name — ok:false citando name', () => {
  const dir = tmpDir('cpt-invalid-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' }, agents: { personas: { 'pr-reviewer': { githubLogin: 'f', tokenEnv: 'T' } } } });
    withIsolatedEnv(dir, () => {
      const results = checkPersonaTokens();
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, false);
      assert.ok(results[0].detail.includes('name'));
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkPersonaTokens: token env ausente — ok:false com fix', () => {
  const dir = tmpDir('cpt-missing-token-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Beatriz', githubLogin: 'x', tokenEnv: 'PRISMANAGE_TEST_CPT_MISSING' } } },
    });
    withIsolatedEnv(dir, () => {
      withEnvVar('PRISMANAGE_TEST_CPT_MISSING', undefined, () => {
        const results = checkPersonaTokens();
        assert.equal(results[0].ok, false);
        assert.ok(results[0].detail.includes('ausente'));
        assert.ok(results[0].fix);
      });
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkPersonaTokens: token env presente — ok:true', () => {
  const dir = tmpDir('cpt-present-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Beatriz', githubLogin: 'x', tokenEnv: 'PRISMANAGE_TEST_CPT_PRESENT' } } },
    });
    withIsolatedEnv(dir, () => {
      withEnvVar('PRISMANAGE_TEST_CPT_PRESENT', 'ghp_fake', () => {
        const results = checkPersonaTokens();
        assert.equal(results[0].ok, true);
        assert.ok(results[0].detail.includes('Beatriz'));
        assert.equal(results[0].fix, null);
      });
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkPersonaTokens: múltiplas personas — 1 item por role', () => {
  const dir = tmpDir('cpt-multi-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: {
        personas: {
          'pr-reviewer': { name: 'Beatriz', githubLogin: 'x', tokenEnv: 'PRISMANAGE_TEST_CPT_A' },
          'orquestrador': { name: 'Camila', githubLogin: 'y', tokenEnv: 'PRISMANAGE_TEST_CPT_B' },
        },
      },
    });
    withIsolatedEnv(dir, () => {
      const results = checkPersonaTokens();
      assert.equal(results.length, 2);
      assert.deepEqual(results.map((r) => r.name).sort(), ['persona:orquestrador', 'persona:pr-reviewer']);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

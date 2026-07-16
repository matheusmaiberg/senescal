/**
 * test/personas.test.mjs — Mapa de personas (lib/personas.mjs + resolvers em github.mjs)
 *
 * Cobre:
 *   (a) Camada 0 (lib/personas.mjs): funções puras, zero config.
 *   (b) Camada 3 (github.mjs): resolvePersonas/getPersonaForRole/renderPersonaLabel/
 *       resolvePersonaToken/resolveCommentIdentity, com override via
 *       agents.personas do manage.config.json (fixture isolada por caso).
 *
 * Backward-compat é o eixo central: sem `agents.personas` configurado, todo
 * resolver reproduz o comportamento equivalente a Actors (renderActor) ou `null`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  PERSONAS_DEFAULT,
  getPersona,
  renderPersonaLabel as renderPersonaLabelPure,
  validatePersona,
} from '../src/lib/personas.mjs';

import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';
import {
  resolvePersonas,
  getPersonaForRole,
  renderPersonaLabel,
  resolvePersonaToken,
  resolveCommentIdentity,
  renderActor,
} from '../src/github/lib/github.mjs';

// ─── Helpers (mesmo padrão de test/config-resolution.test.mjs) ─────────────────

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
  try {
    return fn();
  } finally {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
}

// ─── (a) Camada 0 — lib/personas.mjs (funções puras) ───────────────────────────

test('PERSONAS_DEFAULT: é {} e imutável (Object.freeze) — núcleo não conhece nomes reais', () => {
  assert.deepEqual(PERSONAS_DEFAULT, {});
  assert.ok(Object.isFrozen(PERSONAS_DEFAULT));
});

test('getPersona: role ausente retorna null', () => {
  assert.equal(getPersona('pr-reviewer'), null);
  assert.equal(getPersona('pr-reviewer', PERSONAS_DEFAULT), null);
});

test('getPersona: role presente retorna o objeto da persona', () => {
  const personas = { 'pr-reviewer': { name: 'Fulana', githubLogin: 'fulana-gh', tokenEnv: 'X_TOKEN' } };
  assert.deepEqual(getPersona('pr-reviewer', personas), personas['pr-reviewer']);
});

test('renderPersonaLabelPure: null quando sem persona', () => {
  assert.equal(renderPersonaLabelPure('pr-reviewer'), null);
});

test('renderPersonaLabelPure: "Nome" quando sem title', () => {
  const personas = { 'pr-reviewer': { name: 'Fulana', githubLogin: 'x', tokenEnv: 'X' } };
  assert.equal(renderPersonaLabelPure('pr-reviewer', personas), 'Fulana');
});

test('renderPersonaLabelPure: "Nome (Cargo)" quando há title', () => {
  const personas = { 'pr-reviewer': { name: 'Fulana', title: 'Revisora', githubLogin: 'x', tokenEnv: 'X' } };
  assert.equal(renderPersonaLabelPure('pr-reviewer', personas), 'Fulana (Revisora)');
});

test('validatePersona: não lança quando os 3 campos obrigatórios estão presentes', () => {
  assert.doesNotThrow(() => validatePersona('pr-reviewer', { name: 'F', githubLogin: 'f', tokenEnv: 'T' }));
});

test('validatePersona: persona leve (só name) — não lança', () => {
  assert.doesNotThrow(() => validatePersona('pr-reviewer', { name: 'F' }));
});

test('validatePersona: persona leve (name + githubLogin sem tokenEnv) — não lança', () => {
  assert.doesNotThrow(() => validatePersona('pr-reviewer', { name: 'F', githubLogin: 'f' }));
});

test('validatePersona: lança quando falta name', () => {
  assert.throws(
    () => validatePersona('pr-reviewer', { githubLogin: 'f', tokenEnv: 'T' }),
    (err) => err instanceof Error && err.message.includes('name'),
  );
});

test('validatePersona: lança quando tokenEnv está declarado sem githubLogin (modo completo é atômico)', () => {
  assert.throws(
    () => validatePersona('pr-reviewer', { name: 'F', tokenEnv: 'T' }),
    (err) => err instanceof Error && err.message.includes('githubLogin'),
  );
});

test('validatePersona: lança quando falta name e tem tokenEnv sem githubLogin', () => {
  assert.throws(
    () => validatePersona('pr-reviewer', { tokenEnv: 'T' }),
    (err) => err instanceof Error && err.message.includes('name') && err.message.includes('githubLogin'),
  );
});

test('resolvePersonaToken: persona leve (só name) — retorna null', () => {
  const dir = tmpDir('persona-token-leve-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Ana' } } },
    });
    withIsolatedEnv(dir, () => {
      assert.equal(resolvePersonaToken('pr-reviewer'), null);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveCommentIdentity: persona leve — signature="Nome", shOpts={}', () => {
  const dir = tmpDir('identity-leve-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Carlos', title: 'Revisor' } } },
    });
    withIsolatedEnv(dir, () => {
      const { signature, shOpts } = resolveCommentIdentity('pr-reviewer');
      assert.equal(signature, 'Carlos (Revisor)');
      assert.deepEqual(shOpts, {});
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── (b) Camada 3 — github.mjs (resolvers, com config isolada) ────────────────

test('resolvePersonas: {} quando agents.personas ausente da config', () => {
  const dir = tmpDir('personas-absent-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    withIsolatedEnv(dir, () => {
      assert.deepEqual(resolvePersonas(), {});
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolvePersonas: mescla agents.personas da config sobre o default vazio', () => {
  const dir = tmpDir('personas-merge-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Beatriz', title: 'Revisora', githubLogin: 'beatriz-gh', tokenEnv: 'BEATRIZ_TOKEN' } } },
    });
    withIsolatedEnv(dir, () => {
      const personas = resolvePersonas();
      assert.equal(personas['pr-reviewer']?.name, 'Beatriz');
      assert.ok(Object.isFrozen(personas));
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('getPersonaForRole: null para papel sem persona configurada', () => {
  const dir = tmpDir('persona-role-absent-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    withIsolatedEnv(dir, () => {
      assert.equal(getPersonaForRole('pr-reviewer'), null);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('renderPersonaLabel (facade): null quando sem persona — caller cai pra renderActor', () => {
  const dir = tmpDir('persona-label-absent-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    withIsolatedEnv(dir, () => {
      assert.equal(renderPersonaLabel('pr-reviewer'), null);
      // fallback natural do caller reproduz o comportamento de hoje:
      assert.equal(renderActor('pr-reviewer'), 'pr-reviewer · opus');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolvePersonaToken: null quando papel não tem persona configurada (fallback = requireToken)', () => {
  const dir = tmpDir('persona-token-absent-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    withIsolatedEnv(dir, () => {
      assert.equal(resolvePersonaToken('pr-reviewer'), null);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolvePersonaToken: lança fail-loud quando persona existe mas a env var do token está ausente', () => {
  const dir = tmpDir('persona-token-missing-env-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Beatriz', githubLogin: 'x', tokenEnv: 'PRISMANAGE_TEST_MISSING_TOKEN_XYZ' } } },
    });
    withIsolatedEnv(dir, () => {
      withEnvVar('PRISMANAGE_TEST_MISSING_TOKEN_XYZ', undefined, () => {
        assert.throws(
          () => resolvePersonaToken('pr-reviewer'),
          (err) => err instanceof Error && err.message.includes('PRISMANAGE_TEST_MISSING_TOKEN_XYZ'),
        );
      });
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolvePersonaToken: retorna o valor da env var quando presente', () => {
  const dir = tmpDir('persona-token-present-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Beatriz', githubLogin: 'x', tokenEnv: 'PRISMANAGE_TEST_TOKEN_ABC' } } },
    });
    withIsolatedEnv(dir, () => {
      withEnvVar('PRISMANAGE_TEST_TOKEN_ABC', 'ghp_fake_token_value', () => {
        assert.equal(resolvePersonaToken('pr-reviewer'), 'ghp_fake_token_value');
      });
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveCommentIdentity: sem persona — signature=renderActor(role), shOpts={} (idêntico a hoje)', () => {
  const dir = tmpDir('identity-fallback-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    withIsolatedEnv(dir, () => {
      const { signature, shOpts } = resolveCommentIdentity('pr-reviewer');
      assert.equal(signature, 'pr-reviewer · opus');
      assert.deepEqual(shOpts, {});
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveCommentIdentity: com persona+token — signature="Nome (Cargo)", shOpts.env.GH_TOKEN=token', () => {
  const dir = tmpDir('identity-persona-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'Beatriz', title: 'Revisora', githubLogin: 'x', tokenEnv: 'PRISMANAGE_TEST_TOKEN_DEF' } } },
    });
    withIsolatedEnv(dir, () => {
      withEnvVar('PRISMANAGE_TEST_TOKEN_DEF', 'ghp_outro_fake', () => {
        const { signature, shOpts } = resolveCommentIdentity('pr-reviewer');
        assert.equal(signature, 'Beatriz (Revisora)');
        assert.deepEqual(shOpts, { env: { GH_TOKEN: 'ghp_outro_fake' } });
      });
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

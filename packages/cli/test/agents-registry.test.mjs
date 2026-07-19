/**
 * test/agents-registry.test.mjs — lib/agents-registry.mjs (TG-02, issue #173)
 *
 * Cobre a precedência de fontes de persona:
 *   1. .prismanage/agents.json (versionado, primário)
 *   2. agents.personas do .prismanage/config.json (legado, warning 1x)
 *   3. {} (nenhuma fonte)
 *
 * E a integração com resolvePersonas() (github/lib/github.mjs), garantindo
 * que o shape de persona já em uso no repositório (name/title/voice/...) é
 * preservado sem exigir um campo "modelo" (ver desvio documentado no topo de
 * src/lib/agents-registry.mjs e no relatório da issue #173).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig, loadManageConfig } from '../src/lib/manage-config.mjs';
import {
  readAgentsJson,
  resolvePersonasSource,
  resetAgentsRegistryWarn,
} from '../src/lib/agents-registry.mjs';
import { resolvePersonas } from '../src/github/lib/github.mjs';

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

function writeCanonical(dir, obj = {}) {
  const prismanageDir = nodePath.join(dir, '.prismanage');
  fsSync.mkdirSync(prismanageDir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(prismanageDir, 'config.json'), JSON.stringify(obj), 'utf8');
}

function writeAgentsJson(dir, obj = {}) {
  const prismanageDir = nodePath.join(dir, '.prismanage');
  fsSync.mkdirSync(prismanageDir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(prismanageDir, 'agents.json'), JSON.stringify(obj), 'utf8');
}

function withIsolatedEnv(root, fn) {
  const originalRoot = process.env.PRISMANAGE_ROOT;
  resetProjectRootCache();
  invalidateManageConfig();
  resetAgentsRegistryWarn();
  if (root !== undefined) process.env.PRISMANAGE_ROOT = root;
  else delete process.env.PRISMANAGE_ROOT;
  try {
    return fn();
  } finally {
    if (originalRoot === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = originalRoot;
    resetProjectRootCache();
    invalidateManageConfig();
    resetAgentsRegistryWarn();
  }
}

// ─── readAgentsJson ─────────────────────────────────────────────────────────

test('readAgentsJson: null quando o arquivo não existe', () => {
  const dir = tmpDir('agents-json-absent-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    withIsolatedEnv(dir, () => {
      assert.equal(readAgentsJson(), null);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readAgentsJson: lê e parseia quando o arquivo existe', () => {
  const dir = tmpDir('agents-json-present-');
  try {
    writeAgentsJson(dir, { personas: { implementor: { name: 'Bruno' } } });
    withIsolatedEnv(dir, () => {
      const parsed = readAgentsJson();
      assert.equal(parsed.personas.implementor.name, 'Bruno');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readAgentsJson: JSON inválido lança com o caminho do arquivo na mensagem', () => {
  const dir = tmpDir('agents-json-invalid-');
  try {
    const prismanageDir = nodePath.join(dir, '.prismanage');
    fsSync.mkdirSync(prismanageDir, { recursive: true });
    fsSync.writeFileSync(nodePath.join(prismanageDir, 'agents.json'), '{ nao é json', 'utf8');
    withIsolatedEnv(dir, () => {
      assert.throws(() => readAgentsJson(), (err) => err instanceof Error && err.message.includes('agents.json'));
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── resolvePersonasSource: precedência ─────────────────────────────────────

test('resolvePersonasSource: agents.json presente -> source="agents.json", config ignorado mesmo se presente', () => {
  const dir = tmpDir('agents-registry-precedence-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { implementor: { name: 'DoConfig (nao deveria aparecer)' } } },
    });
    writeAgentsJson(dir, { personas: { implementor: { name: 'DoAgentsJson' } } });

    withIsolatedEnv(dir, () => {
      const cfg = loadManageConfig();
      const result = resolvePersonasSource(cfg);
      assert.equal(result.source, 'agents.json');
      assert.equal(result.personas.implementor.name, 'DoAgentsJson');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolvePersonasSource: agents.json ausente, config.agents.personas presente -> fallback + warning 1x', () => {
  const dir = tmpDir('agents-registry-fallback-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { implementor: { name: 'DoConfig' } } },
    });

    withIsolatedEnv(dir, () => {
      const warnings = [];
      const origWarn = console.warn;
      console.warn = (...a) => warnings.push(a.join(' '));
      try {
        const cfg = loadManageConfig();
        const r1 = resolvePersonasSource(cfg);
        const r2 = resolvePersonasSource(cfg);
        assert.equal(r1.source, 'config.json');
        assert.equal(r1.personas.implementor.name, 'DoConfig');
        assert.equal(r2.personas.implementor.name, 'DoConfig');

        const depWarns = warnings.filter((w) => /DEPRECIADO/i.test(w));
        assert.equal(depWarns.length, 1, 'warning de depreciação deve aparecer no máximo 1x por processo');
      } finally {
        console.warn = origWarn;
      }
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolvePersonasSource: nenhuma fonte configurada -> {} , source="none", sem warning', () => {
  const dir = tmpDir('agents-registry-none-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    withIsolatedEnv(dir, () => {
      const warnings = [];
      const origWarn = console.warn;
      console.warn = (...a) => warnings.push(a.join(' '));
      try {
        const cfg = loadManageConfig();
        const result = resolvePersonasSource(cfg);
        assert.deepEqual(result.personas, {});
        assert.equal(result.source, 'none');
        assert.equal(warnings.length, 0);
      } finally {
        console.warn = origWarn;
      }
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Integração: resolvePersonas() (github.mjs) usa agents.json quando presente ──

test('resolvePersonas: com .prismanage/agents.json presente, o shape existente (name/title/voice) é preservado', () => {
  const dir = tmpDir('agents-registry-integration-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    writeAgentsJson(dir, {
      personas: {
        'pr-reviewer': { name: 'Beatriz', title: 'Revisora', voice: 'crítica', githubLogin: 'beatriz-gh', tokenEnv: 'BEATRIZ_TOKEN' },
      },
    });

    withIsolatedEnv(dir, () => {
      const personas = resolvePersonas();
      assert.equal(personas['pr-reviewer'].name, 'Beatriz');
      assert.equal(personas['pr-reviewer'].title, 'Revisora');
      assert.equal(personas['pr-reviewer'].voice, 'crítica');
      assert.equal(personas['pr-reviewer'].githubLogin, 'beatriz-gh');
      // Nenhum campo "modelo"/"papel"/"nome" (pt-BR) é exigido ou inventado.
      assert.equal(personas['pr-reviewer'].modelo, undefined);
      assert.ok(Object.isFrozen(personas));
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolvePersonas: sem agents.json, cai para agents.personas do config (backward-compat total)', () => {
  const dir = tmpDir('agents-registry-backward-compat-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { implementor: { name: 'Bruno', title: 'Implementação' } } },
    });
    withIsolatedEnv(dir, () => {
      const personas = resolvePersonas();
      assert.equal(personas.implementor.name, 'Bruno');
      assert.equal(personas.implementor.title, 'Implementação');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

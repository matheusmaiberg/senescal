/**
 * test/agent-persona-roster.test.mjs — agent/check/{persona,roster}.mjs
 *
 * Cobre o gate central de backward-compat: sem agents.personas configurado,
 * `roster --role-group X` retorna [] (nenhum papel tem group) — é o sinal que
 * as workflows usam para cair no papel legado único, sem chamada extra de
 * classificação.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { resolveProjectRoot, resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';

import personaPlugin from '../src/agent/check/persona.mjs';
import rosterPlugin from '../src/agent/check/roster.mjs';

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

function ctxWith({ positional = [], flags = {} } = {}) {
  return { args: { positional, flags } };
}

// ─── agent check persona ────────────────────────────────────────────────────────

test('persona: sem argumento <role> — ok:false com fix_hint', async () => {
  const result = await personaPlugin.run(ctxWith());
  assert.equal(result.ok, false);
  assert.ok(result.fix_hint);
});

test('persona: papel sem persona mas ator válido — has_persona:false, actor_label do renderActor', async () => {
  const dir = tmpDir('persona-plugin-fallback-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withIsolatedEnv(dir, async () => {
      const result = await personaPlugin.run(ctxWith({ positional: ['pr-reviewer'] }));
      assert.equal(result.ok, true);
      assert.equal(result.has_persona, false);
      assert.equal(result.actor_label, 'pr-reviewer · opus');
      assert.equal(result.persona, null);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('persona: papel desconhecido (nem persona, nem ator) — ok:false', async () => {
  const dir = tmpDir('persona-plugin-unknown-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withIsolatedEnv(dir, async () => {
      const result = await personaPlugin.run(ctxWith({ positional: ['papel-que-nao-existe'] }));
      assert.equal(result.ok, false);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('persona: papel com persona configurada — has_persona:true, campos corretos', async () => {
  const dir = tmpDir('persona-plugin-configured-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: {
        personas: {
          'pr-reviewer': {
            group: 'reviewer', name: 'Beatriz Lima', title: 'Revisora de Qualidade',
            voice: 'crítica mas justa', githubLogin: 'beatriz-gh', email: 'beatriz@example.com',
            tokenEnv: 'X_TOKEN', claudeAgent: 'pr-reviewer',
          },
        },
      },
    });
    await withIsolatedEnv(dir, async () => {
      const result = await personaPlugin.run(ctxWith({ positional: ['pr-reviewer'] }));
      assert.equal(result.ok, true);
      assert.equal(result.has_persona, true);
      assert.equal(result.claude_agent, 'pr-reviewer');
      assert.equal(result.persona.name, 'Beatriz Lima');
      assert.equal(result.persona.title, 'Revisora de Qualidade');
      assert.equal(result.persona.github_login, 'beatriz-gh');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('persona: claude_agent cai pro próprio role quando claudeAgent ausente', async () => {
  const dir = tmpDir('persona-plugin-claudeagent-fallback-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'pr-reviewer': { name: 'F', githubLogin: 'f', tokenEnv: 'X' } } },
    });
    await withIsolatedEnv(dir, async () => {
      const result = await personaPlugin.run(ctxWith({ positional: ['pr-reviewer'] }));
      assert.equal(result.claude_agent, 'pr-reviewer');
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── agent check roster ─────────────────────────────────────────────────────────

test('roster (GATE de backward-compat): sem agents.personas, --role-group implementor retorna []', async () => {
  const dir = tmpDir('roster-empty-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withIsolatedEnv(dir, async () => {
      const result = await rosterPlugin.run(ctxWith({ flags: { 'role-group': 'implementor' } }));
      assert.equal(result.ok, true);
      assert.deepEqual(result.roster, []);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('roster: sem filtro, lista todos os ACTORS default quando sem persona configurada', async () => {
  const dir = tmpDir('roster-no-filter-');
  try {
    writeCanonical(dir, { repo: { owner: 'a', name: 'b' } });
    await withIsolatedEnv(dir, async () => {
      const result = await rosterPlugin.run(ctxWith());
      const roles = result.roster.map((r) => r.role).sort();
      assert.deepEqual(roles, ['humano', 'implementor', 'orquestrador', 'pr-reviewer', 'spec-planner']);
      assert.ok(result.roster.every((r) => r.has_persona === false));
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('roster: com 2 personas de group "implementor" (+ journal.actors), filtro retorna as 2', async () => {
  const dir = tmpDir('roster-implementor-split-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: {
        personas: {
          'implementor-code': { group: 'implementor', name: 'Rafael', githubLogin: 'r', tokenEnv: 'R_T', claudeAgent: 'github-implementor' },
          'implementor-content': { group: 'implementor', name: 'Juliana', githubLogin: 'j', tokenEnv: 'J_T', claudeAgent: 'content-implementor' },
        },
      },
      journal: { actors: { 'implementor-code': 'sonnet', 'implementor-content': 'sonnet' } },
    });
    await withIsolatedEnv(dir, async () => {
      const result = await rosterPlugin.run(ctxWith({ flags: { 'role-group': 'implementor' } }));
      assert.equal(result.roster.length, 2);
      const roles = result.roster.map((r) => r.role).sort();
      assert.deepEqual(roles, ['implementor-code', 'implementor-content']);
      assert.ok(result.roster.every((r) => r.has_persona === true));
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('roster: papel só-persona sem entrada em ACTORS/journal.actors não lança (actor_label null)', async () => {
  const dir = tmpDir('roster-persona-only-');
  try {
    writeCanonical(dir, {
      repo: { owner: 'a', name: 'b' },
      agents: { personas: { 'papel-sem-actor': { group: 'x', name: 'F', githubLogin: 'f', tokenEnv: 'T' } } },
    });
    await withIsolatedEnv(dir, async () => {
      let result;
      await assert.doesNotReject(async () => { result = await rosterPlugin.run(ctxWith()); });
      const entry = result.roster.find((r) => r.role === 'papel-sem-actor');
      assert.ok(entry);
      assert.equal(entry.actor_label, null);
      assert.equal(entry.has_persona, true);
    });
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * test/agent-check-list-personas.test.mjs — agent/check/list.mjs (TG-06, issue #173)
 *
 * Cobre a parte NOVA de `agent check list`: merge de persona/assignment
 * (AssignmentResolver) e detecção de colisão de nome (AC-016/AC-017). O
 * radar de worktree "cru" (sujo/ahead/behind/órfão) já é coberto por
 * test/agent-sessions.test.mjs — aqui o foco é só a camada de persona.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';
import { resetAgentsRegistryWarn } from '../src/lib/agents-registry.mjs';
import listCmd from '../src/agent/check/list.mjs';
import { upsertAgentState } from '../src/agent/lib/state.mjs';
import { worktreePath, registrySet } from '../src/agent/lib/worktree.mjs';
import { git } from '../src/lib/git.mjs';

const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

function initRepo(dir) {
  git(['init', '-q'], { cwd: dir });
  git(['config', 'user.email', 'test@example.com'], { cwd: dir });
  git(['config', 'user.name', 'Test'], { cwd: dir });
  git(['config', 'commit.gpgsign', 'false'], { cwd: dir });
}

function repoOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  return root;
}

function makeCtx({ root, config = {} }) {
  return { log: noopLog, paths: { root }, config, args: { positional: [], flags: {}, dryRun: false } };
}

/** ISO fresco relativo a Date.now (dentro do TTL de 24h do agents-state, #509) —
 *  timestamps fixos antigos expiram na leitura e a entrada some do resolver. */
function freshIso(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString();
}

function addAgent(ctx, root, name) {
  git(['branch', '-q', `agent/${name}`], { cwd: root });
  git(['worktree', 'add', '-q', worktreePath(ctx, name), `agent/${name}`], { cwd: root });
  registrySet(ctx, name, { path: worktreePath(ctx, name), branch: `agent/${name}`, base: 'master' });
}

function withIsolatedRoot(root, fn) {
  const originalRoot = process.env.SENESCAL_ROOT;
  resetProjectRootCache();
  invalidateManageConfig();
  resetAgentsRegistryWarn();
  process.env.SENESCAL_ROOT = root;
  try {
    return fn();
  } finally {
    if (originalRoot === undefined) delete process.env.SENESCAL_ROOT;
    else process.env.SENESCAL_ROOT = originalRoot;
    resetProjectRootCache();
    invalidateManageConfig();
    resetAgentsRegistryWarn();
  }
}

test('agent check list: sem agentes — comportamento baseline preservado (sem colisões)', async () => {
  const root = repoOnMaster('checklist-empty-');
  try {
    await withIsolatedRoot(root, async () => {
      const ctx = makeCtx({ root });
      const result = await listCmd.run(ctx);
      assert.equal(result.ok, true);
      assert.equal(result.message, 'Nenhum agente ativo.');
      assert.deepEqual(result.agents, []);
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('agent check list: 1 agente com persona atribuída — sem colisão, persona populada', async () => {
  const root = repoOnMaster('checklist-persona-');
  try {
    const senescalDir = nodePath.join(root, '.senescal');
    fsSync.mkdirSync(senescalDir, { recursive: true });
    fsSync.writeFileSync(
      nodePath.join(senescalDir, 'agents.json'),
      JSON.stringify({ personas: { implementor: { name: 'Bruno Teixeira', title: 'Implementação' } } }),
      'utf8',
    );

    await withIsolatedRoot(root, async () => {
      const ctx = makeCtx({ root });
      addAgent(ctx, root, 'foo');
      upsertAgentState(ctx, { session_id: 's1', persona: 'implementor', worktree_path: worktreePath(ctx, 'foo') });

      const result = await listCmd.run(ctx);
      assert.equal(result.ok, true);
      assert.equal(result.collisions.length, 0);
      const [agent] = result.agents;
      assert.equal(agent.role, 'implementor');
      assert.equal(agent.persona.name, 'Bruno Teixeira');
      assert.equal(agent.collision, false);
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('agent check list: 2 agentes com a MESMA persona — detecta colisão e marca a ativa', async () => {
  const root = repoOnMaster('checklist-collision-');
  try {
    await withIsolatedRoot(root, async () => {
      const ctx = makeCtx({ root });
      addAgent(ctx, root, 'aaa');
      addAgent(ctx, root, 'zzz');
      upsertAgentState(ctx, {
        session_id: 's-aaa', persona: 'implementor', worktree_path: worktreePath(ctx, 'aaa'),
        last_heartbeat: freshIso(-3 * 60 * 1000),
      });
      upsertAgentState(ctx, {
        session_id: 's-zzz', persona: 'implementor', worktree_path: worktreePath(ctx, 'zzz'),
        last_heartbeat: freshIso(-60 * 1000), // mais recente — ativa (asserts abaixo)
      });

      const result = await listCmd.run(ctx);
      assert.equal(result.ok, true);
      assert.equal(result.collisions.length, 1);
      assert.equal(result.collisions[0].role, 'implementor');
      assert.equal(result.collisions[0].active.name, 'zzz');

      const byName = Object.fromEntries(result.agents.map((a) => [a.name, a]));
      assert.equal(byName.zzz.collision, false, 'a sessão ativa não deve ser marcada como colisão');
      assert.equal(byName.aaa.collision, true, 'a sessão não-ativa deve ser marcada como colisão');

      assert.ok(result.message.includes('colisão'));
      assert.ok(result.details.some((d) => d.includes('COLISÃO DE PERSONA') || d.includes('colisão(ões) de persona')));
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

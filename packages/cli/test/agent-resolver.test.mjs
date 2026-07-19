/**
 * test/agent-resolver.test.mjs — agent/lib/resolver.mjs — AssignmentResolver
 * (TG-03, issue #173)
 *
 * Cobre: merge de git worktree list (ground truth) + agents-state.json
 * (metadado efêmero) + mailboxes (sinal de atividade) em runtime, SEM cache
 * (AC-012) — e detectPersonaCollisions (AC-016/AC-017).
 *
 * Combina os dois padrões já estabelecidos no repo:
 *   - repos git TEMPORÁRIOS reais (test/agent-sessions.test.mjs) p/ listSessions;
 *   - isolamento de PRISMANAGE_ROOT (test/personas.test.mjs) p/ a leitura de
 *     .prismanage/agents.json via lib/agents-registry.mjs (que resolve o root
 *     via process.env, independente de ctx.paths.root).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';
import { resetAgentsRegistryWarn } from '../src/lib/agents-registry.mjs';
import { resolveAssignments, detectPersonaCollisions, lastSignal } from '../src/agent/lib/resolver.mjs';
import { upsertAgentState } from '../src/agent/lib/state.mjs';
import { appendMessage } from '../src/agent/lib/mailbox.mjs';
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

function addAgent(ctx, root, name) {
  git(['branch', '-q', `agent/${name}`], { cwd: root });
  git(['worktree', 'add', '-q', worktreePath(ctx, name), `agent/${name}`], { cwd: root });
  registrySet(ctx, name, { path: worktreePath(ctx, name), branch: `agent/${name}`, base: 'master' });
}

/** Isola PRISMANAGE_ROOT (leitura de .prismanage/agents.json pelo resolver). */
function withIsolatedRoot(root, fn) {
  const originalRoot = process.env.PRISMANAGE_ROOT;
  resetProjectRootCache();
  invalidateManageConfig();
  resetAgentsRegistryWarn();
  process.env.PRISMANAGE_ROOT = root;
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

// ─── resolveAssignments: baseline ───────────────────────────────────────────

test('resolveAssignments: sem sessões -> []', () => {
  const root = repoOnMaster('resolver-empty-');
  try {
    withIsolatedRoot(root, () => {
      const ctx = makeCtx({ root });
      assert.deepEqual(resolveAssignments(ctx), []);
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('resolveAssignments: agente sem entrada em agents-state.json -> role/persona null', () => {
  const root = repoOnMaster('resolver-no-state-');
  try {
    withIsolatedRoot(root, () => {
      const ctx = makeCtx({ root });
      addAgent(ctx, root, 'foo');

      const assignments = resolveAssignments(ctx);
      assert.equal(assignments.length, 1);
      assert.equal(assignments[0].name, 'foo');
      assert.equal(assignments[0].role, null);
      assert.equal(assignments[0].persona, null);
      assert.equal(assignments[0].session_id, null);
      assert.equal(assignments[0].mailbox_last_activity, null);
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── resolveAssignments: merge com state.json + registry de personas ────────

test('resolveAssignments: mergeia persona (agents.json) + active_issue/heartbeat (state.json) via worktree_path', () => {
  const root = repoOnMaster('resolver-merge-');
  try {
    const prismanageDir = nodePath.join(root, '.prismanage');
    fsSync.mkdirSync(prismanageDir, { recursive: true });
    fsSync.writeFileSync(
      nodePath.join(prismanageDir, 'agents.json'),
      JSON.stringify({ personas: { implementor: { name: 'Bruno Teixeira', title: 'Implementação' } } }),
      'utf8',
    );

    withIsolatedRoot(root, () => {
      const ctx = makeCtx({ root });
      addAgent(ctx, root, 'foo');
      const wtPath = worktreePath(ctx, 'foo');

      upsertAgentState(ctx, {
        session_id: 'sess-1',
        persona: 'implementor',
        worktree_path: wtPath,
        active_issue: '#173',
        last_heartbeat: '2026-07-17T10:00:00.000Z',
      });

      const [assignment] = resolveAssignments(ctx);
      assert.equal(assignment.session_id, 'sess-1');
      assert.equal(assignment.role, 'implementor');
      assert.equal(assignment.persona.name, 'Bruno Teixeira');
      assert.equal(assignment.active_issue, '#173');
      assert.equal(assignment.last_heartbeat, '2026-07-17T10:00:00.000Z');
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('resolveAssignments: mailbox_last_activity vem do mailbox do role (spoke) quando existe', () => {
  const root = repoOnMaster('resolver-mailbox-');
  try {
    withIsolatedRoot(root, () => {
      const ctx = makeCtx({ root });
      addAgent(ctx, root, 'foo');
      const wtPath = worktreePath(ctx, 'foo');
      upsertAgentState(ctx, { session_id: 'sess-1', persona: 'implementor', worktree_path: wtPath });

      const line = appendMessage(ctx, 'implementor', { from: 'orquestrador', type: 'task', content: 'oi' });
      const expectedTs = line.split(' | ')[0];

      const [assignment] = resolveAssignments(ctx);
      assert.equal(assignment.mailbox_last_activity, expectedTs);
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── AC-012: nunca cacheia ───────────────────────────────────────────────────

test('resolveAssignments: NUNCA cacheia — 2ª chamada reflete mutação feita entre as chamadas', () => {
  const root = repoOnMaster('resolver-no-cache-');
  try {
    withIsolatedRoot(root, () => {
      const ctx = makeCtx({ root });
      addAgent(ctx, root, 'foo');
      const wtPath = worktreePath(ctx, 'foo');

      const before = resolveAssignments(ctx);
      assert.equal(before[0].role, null, 'sem state ainda — role null');

      upsertAgentState(ctx, { session_id: 'sess-1', persona: 'implementor', worktree_path: wtPath });

      const after = resolveAssignments(ctx);
      assert.equal(after[0].role, 'implementor', 'mesma ctx, 2ª chamada deve refletir a mutação — sem cache stale');
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── detectPersonaCollisions (AC-016/AC-017) ────────────────────────────────

test('detectPersonaCollisions: sem 2 sessões com o mesmo role -> []', () => {
  const root = repoOnMaster('resolver-no-collision-');
  try {
    withIsolatedRoot(root, () => {
      const ctx = makeCtx({ root });
      addAgent(ctx, root, 'foo');
      addAgent(ctx, root, 'bar');
      upsertAgentState(ctx, { session_id: 's1', persona: 'implementor', worktree_path: worktreePath(ctx, 'foo') });
      upsertAgentState(ctx, { session_id: 's2', persona: 'pr-reviewer', worktree_path: worktreePath(ctx, 'bar') });

      const assignments = resolveAssignments(ctx);
      assert.deepEqual(detectPersonaCollisions(assignments), []);
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detectPersonaCollisions: 2 sessões com o mesmo role -> 1 colisão; ativa = sinal de atividade mais recente', () => {
  const root = repoOnMaster('resolver-collision-');
  try {
    withIsolatedRoot(root, () => {
      const ctx = makeCtx({ root });
      addAgent(ctx, root, 'foo');
      addAgent(ctx, root, 'bar');
      upsertAgentState(ctx, {
        session_id: 's-foo', persona: 'implementor', worktree_path: worktreePath(ctx, 'foo'),
        last_heartbeat: '2026-07-17T09:00:00.000Z',
      });
      upsertAgentState(ctx, {
        session_id: 's-bar', persona: 'implementor', worktree_path: worktreePath(ctx, 'bar'),
        last_heartbeat: '2026-07-17T11:00:00.000Z', // mais recente
      });

      const assignments = resolveAssignments(ctx);
      const collisions = detectPersonaCollisions(assignments);

      assert.equal(collisions.length, 1);
      assert.equal(collisions[0].role, 'implementor');
      assert.equal(collisions[0].sessions.length, 2);
      assert.equal(collisions[0].active.name, 'bar', 'sessão com heartbeat mais recente deve ser a ativa');
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detectPersonaCollisions: sem nenhum sinal de atividade -> ativa = primeira do grupo (determinístico)', () => {
  const root = repoOnMaster('resolver-collision-no-signal-');
  try {
    withIsolatedRoot(root, () => {
      const ctx = makeCtx({ root });
      addAgent(ctx, root, 'aaa');
      addAgent(ctx, root, 'zzz');
      upsertAgentState(ctx, { session_id: 's-aaa', persona: 'implementor', worktree_path: worktreePath(ctx, 'aaa') });
      upsertAgentState(ctx, { session_id: 's-zzz', persona: 'implementor', worktree_path: worktreePath(ctx, 'zzz') });

      const assignments = resolveAssignments(ctx);
      const [collision] = detectPersonaCollisions(assignments);
      // listSessions ordena por nome (localeCompare) -> 'aaa' vem antes de 'zzz'.
      assert.equal(collision.active.name, 'aaa');
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('lastSignal: null sem heartbeat nem atividade de mailbox; prefere o mais recente entre os dois', () => {
  assert.equal(lastSignal({ last_heartbeat: null, mailbox_last_activity: null }), null);
  assert.equal(
    lastSignal({ last_heartbeat: '2026-01-01T00:00:00.000Z', mailbox_last_activity: '2026-06-01T00:00:00.000Z' }),
    '2026-06-01T00:00:00.000Z',
  );
  assert.equal(
    lastSignal({ last_heartbeat: '2026-06-01T00:00:00.000Z', mailbox_last_activity: null }),
    '2026-06-01T00:00:00.000Z',
  );
});

/**
 * test/agent-state-store.test.mjs — agent/lib/state.mjs — AgentStateStore (TG-03, issue #173)
 *
 * Cobre: first run cria `.prismanage/agents-state.json` vazio (AC-013),
 * fail-soft em JSON corrompido, upsert/remove/get por session_id, e a âncora
 * na worktree PRINCIPAL (mesmo racional de RAD-002 / mailbox.mjs).
 *
 * ISP: este módulo é testado isoladamente do resolver — nenhum destes testes
 * depende de git worktree list além do necessário para resolver a âncora.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  stateFilePath,
  readState,
  writeState,
  upsertAgentState,
  removeAgentState,
  getAgentState,
} from '../src/agent/lib/state.mjs';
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

// ─── First run (AC-013) ─────────────────────────────────────────────────────

test('readState: first run — leitura PURA: devolve { agents: [] } SEM criar o arquivo', () => {
  const root = repoOnMaster('state-first-run-');
  try {
    const ctx = makeCtx({ root });
    const file = stateFilePath(ctx);
    assert.equal(fsSync.existsSync(file), false);

    const state = readState(ctx);
    assert.deepEqual(state, { agents: [] });
    assert.equal(fsSync.existsSync(file), false,
      'leitura NÃO deve persistir nada — comando read-only (agent check list) não pode escrever no worktree principal');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('first write (AC-013): o arquivo nasce no primeiro upsertAgentState, não na leitura', () => {
  const root = repoOnMaster('state-first-write-');
  try {
    const ctx = makeCtx({ root });
    const file = stateFilePath(ctx);

    readState(ctx); // leitura antes do write continua sem criar nada
    assert.equal(fsSync.existsSync(file), false);

    upsertAgentState(ctx, { session_id: 's1', persona: 'implementor' });
    assert.equal(fsSync.existsSync(file), true, 'primeiro write real deve criar o arquivo');
    assert.deepEqual(
      JSON.parse(fsSync.readFileSync(file, 'utf-8')),
      { agents: [{ session_id: 's1', persona: 'implementor' }] },
    );
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readState: first run em chamadas sucessivas devolve instâncias INDEPENDENTES (sem estado compartilhado)', () => {
  const root = repoOnMaster('state-first-run-fresh-');
  try {
    const ctx = makeCtx({ root });
    const a = readState(ctx);
    a.agents.push({ session_id: 'mutado' });
    const b = readState(ctx);
    assert.deepEqual(b, { agents: [] }, 'mutação no retorno de uma leitura não pode vazar para a próxima');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readState: JSON corrompido degrada para { agents: [] } sem lançar', () => {
  const root = repoOnMaster('state-corrupt-');
  try {
    const ctx = makeCtx({ root });
    const file = stateFilePath(ctx);
    fsSync.mkdirSync(nodePath.dirname(file), { recursive: true });
    fsSync.writeFileSync(file, '{ nao é json valido', 'utf-8');

    let state;
    assert.doesNotThrow(() => { state = readState(ctx); });
    assert.deepEqual(state, { agents: [] });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readState: shape sem "agents" (array) degrada para { agents: [] }', () => {
  const root = repoOnMaster('state-bad-shape-');
  try {
    const ctx = makeCtx({ root });
    const file = stateFilePath(ctx);
    fsSync.mkdirSync(nodePath.dirname(file), { recursive: true });
    fsSync.writeFileSync(file, JSON.stringify({ foo: 'bar' }), 'utf-8');

    assert.deepEqual(readState(ctx), { agents: [] });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── writeState / upsert / remove / get ─────────────────────────────────────

test('writeState + readState: round-trip preserva os dados', () => {
  const root = repoOnMaster('state-roundtrip-');
  try {
    const ctx = makeCtx({ root });
    writeState(ctx, { agents: [{ session_id: 's1', persona: 'implementor' }] });
    assert.deepEqual(readState(ctx), { agents: [{ session_id: 's1', persona: 'implementor' }] });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('upsertAgentState: sem session_id lança', () => {
  const root = repoOnMaster('state-upsert-noid-');
  try {
    const ctx = makeCtx({ root });
    assert.throws(() => upsertAgentState(ctx, { persona: 'implementor' }));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('upsertAgentState: insere nova entrada', () => {
  const root = repoOnMaster('state-upsert-insert-');
  try {
    const ctx = makeCtx({ root });
    const entry = upsertAgentState(ctx, {
      session_id: 's1', persona: 'implementor', worktree_path: '/repo/worktrees/x', active_issue: '#173',
    });
    assert.equal(entry.persona, 'implementor');
    assert.equal(readState(ctx).agents.length, 1);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('upsertAgentState: atualiza (merge raso) entrada existente pelo session_id', () => {
  const root = repoOnMaster('state-upsert-update-');
  try {
    const ctx = makeCtx({ root });
    upsertAgentState(ctx, { session_id: 's1', persona: 'implementor', active_issue: '#173' });
    const updated = upsertAgentState(ctx, { session_id: 's1', last_heartbeat: '2026-07-17T10:00:00.000Z' });

    assert.equal(updated.persona, 'implementor', 'campo não tocado deve ser preservado (merge, não substituição)');
    assert.equal(updated.active_issue, '#173');
    assert.equal(updated.last_heartbeat, '2026-07-17T10:00:00.000Z');
    assert.equal(readState(ctx).agents.length, 1, 'update não deve duplicar a entrada');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('getAgentState: null quando não existe; objeto quando existe', () => {
  const root = repoOnMaster('state-get-');
  try {
    const ctx = makeCtx({ root });
    assert.equal(getAgentState(ctx, 's1'), null);
    upsertAgentState(ctx, { session_id: 's1', persona: 'pr-reviewer' });
    assert.equal(getAgentState(ctx, 's1').persona, 'pr-reviewer');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('removeAgentState: remove entrada existente (true) e é no-op p/ inexistente (false)', () => {
  const root = repoOnMaster('state-remove-');
  try {
    const ctx = makeCtx({ root });
    upsertAgentState(ctx, { session_id: 's1', persona: 'implementor' });
    upsertAgentState(ctx, { session_id: 's2', persona: 'pr-reviewer' });

    assert.equal(removeAgentState(ctx, 's1'), true);
    assert.deepEqual(readState(ctx).agents.map((a) => a.session_id), ['s2']);
    assert.equal(removeAgentState(ctx, 's1'), false, 'segunda remoção da mesma sessão é no-op');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── Âncora na worktree PRINCIPAL ───────────────────────────────────────────

test('stateFilePath: de dentro de uma worktree vinculada, resolve para o MESMO arquivo da principal', () => {
  const root = repoOnMaster('state-anchor-');
  try {
    const mainCtx = makeCtx({ root });
    git(['branch', '-q', 'agent/state-test'], { cwd: root });
    git(['worktree', 'add', '-q', worktreePath(mainCtx, 'state-test'), 'agent/state-test'], { cwd: root });
    registrySet(mainCtx, 'state-test', { path: worktreePath(mainCtx, 'state-test'), branch: 'agent/state-test', base: 'master' });

    const linkedCtx = makeCtx({ root: worktreePath(mainCtx, 'state-test') });
    assert.equal(nodePath.resolve(stateFilePath(linkedCtx)), nodePath.resolve(stateFilePath(mainCtx)));

    upsertAgentState(linkedCtx, { session_id: 'from-linked', persona: 'implementor' });
    assert.equal(getAgentState(mainCtx, 'from-linked')?.persona, 'implementor');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

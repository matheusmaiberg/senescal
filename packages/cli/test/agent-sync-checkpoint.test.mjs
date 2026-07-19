/**
 * test/agent-sync-checkpoint.test.mjs — agent/sync/checkpoint.mjs (TG-02,
 * issue #175 — review c1, W5: superfície CLI do plugin).
 *
 * Cobre o `run(ctx)` do plugin:
 * - issue inválida/ausente → ok:false com fix_hint (não lança).
 * - `--spoke` explícito grava o checkpoint no arquivo certo.
 * - sem `--spoke` e sem persona registrada p/ a worktree → ok:false pedindo
 *   `--spoke` (nunca adivinha).
 * - resolução AUTOMÁTICA de spoke via assignments (worktree + agents-state
 *   com persona + worktree_path — mesmo casamento do resolver), inclusive com
 *   case divergente no win32 (review c1, W1).
 * - mailbox pendente do spoke embutido na seção "Mailbox pendente".
 * - flags: `--files` split por vírgula; `--note` numérica não é descartada
 *   em silêncio (review c1, I3).
 *
 * Usa repositórios git TEMPORÁRIOS reais (offline) + isolamento de
 * PRISMANAGE_ROOT (padrão de test/agent-resolver.test.mjs).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import checkpointPlugin from '../src/agent/sync/checkpoint.mjs';
import { readCheckpoint, checkpointPath } from '../src/agent/lib/checkpoint.mjs';
import { appendMessage } from '../src/agent/lib/mailbox.mjs';
import { upsertAgentState } from '../src/agent/lib/state.mjs';
import { worktreePath, registrySet } from '../src/agent/lib/worktree.mjs';
import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';
import { resetAgentsRegistryWarn } from '../src/lib/agents-registry.mjs';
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

function makeCtx({ root, config = {}, positional = [], flags = {} }) {
  return { log: noopLog, paths: { root }, config, args: { positional, flags, dryRun: false } };
}

function addAgent(ctx, root, name) {
  git(['branch', '-q', `agent/${name}`], { cwd: root });
  git(['worktree', 'add', '-q', worktreePath(ctx, name), `agent/${name}`], { cwd: root });
  registrySet(ctx, name, { path: worktreePath(ctx, name), branch: `agent/${name}`, base: 'master' });
}

/**
 * Isola PRISMANAGE_ROOT (leitura de .prismanage/agents.json pelo resolver).
 * Async-aware: aguarda fn() antes de restaurar o env (o run do plugin é async).
 */
async function withIsolatedRoot(root, fn) {
  const originalRoot = process.env.PRISMANAGE_ROOT;
  resetProjectRootCache();
  invalidateManageConfig();
  resetAgentsRegistryWarn();
  process.env.PRISMANAGE_ROOT = root;
  try {
    return await fn();
  } finally {
    if (originalRoot === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = originalRoot;
    resetProjectRootCache();
    invalidateManageConfig();
    resetAgentsRegistryWarn();
  }
}

// ─── validação de argumentos ────────────────────────────────────────────────

test('run: sem argumento <issue> → ok:false com fix_hint (não lança)', async () => {
  const root = repoOnMaster('sync-ckpt-noarg-');
  try {
    const res = await checkpointPlugin.run(makeCtx({ root }));
    assert.equal(res.ok, false);
    assert.match(res.message, /obrigatório/i);
    assert.ok(res.fix_hint);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('run: issue não-numérica → ok:false (não lança)', async () => {
  const root = repoOnMaster('sync-ckpt-badissue-');
  try {
    const res = await checkpointPlugin.run(makeCtx({ root, positional: ['abc'] }));
    assert.equal(res.ok, false);
    assert.match(res.message, /abc/);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('run: "#175" e "175" são aceitos como referência de issue', async () => {
  const root = repoOnMaster('sync-ckpt-hashref-');
  try {
    const ctx = makeCtx({ root, positional: ['#175'], flags: { spoke: 'implementor' } });
    const res = await checkpointPlugin.run(ctx);
    assert.equal(res.ok, true);
    assert.equal(res.issue_number, 175);
    assert.ok(fsSync.existsSync(checkpointPath(ctx, 'implementor', 175)));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── spoke explícito e falha loud sem spoke ─────────────────────────────────

test('run: --spoke explícito grava o checkpoint com as flags mapeadas', async () => {
  const root = repoOnMaster('sync-ckpt-explicit-');
  try {
    const ctx = makeCtx({
      root,
      positional: ['175'],
      flags: { spoke: 'implementor', stage: 'implementing', files: 'a.mjs, b.mjs', next: 'rodar gates', note: 'decisão X' },
    });
    const res = await checkpointPlugin.run(ctx);
    assert.equal(res.ok, true);
    assert.equal(res.spoke, 'implementor');

    const cp = readCheckpoint(ctx, 'implementor', 175);
    assert.equal(cp.sections.pipelineState, 'implementing');
    assert.match(cp.sections.filesTouched, /- a\.mjs\n- b\.mjs/);
    assert.equal(cp.sections.nextAction, 'rodar gates');
    assert.equal(cp.sections.decisions, 'decisão X');
    assert.match(cp.sections.mailboxPending, /nenhuma mensagem pendente/);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('run: --spoke inválido → ok:false (validateSpokeName reusado via writeCheckpoint)', async () => {
  const root = repoOnMaster('sync-ckpt-badspoke-');
  try {
    const ctx = makeCtx({ root, positional: ['175'], flags: { spoke: 'PR Reviewer' } });
    const res = await checkpointPlugin.run(ctx);
    assert.equal(res.ok, false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('run: sem --spoke e sem persona registrada → ok:false pedindo --spoke (nunca adivinha)', async () => {
  const root = repoOnMaster('sync-ckpt-nospoke-');
  try {
    await withIsolatedRoot(root, async () => {
      const res = await checkpointPlugin.run(makeCtx({ root, positional: ['175'] }));
      assert.equal(res.ok, false);
      assert.match(res.fix_hint, /--spoke/);
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── resolução automática de spoke (assignments) ────────────────────────────

test('run: resolve o spoke automaticamente pela worktree corrente (persona no state)', async () => {
  const root = repoOnMaster('sync-ckpt-autospoke-');
  try {
    await withIsolatedRoot(root, async () => {
      const mainCtx = makeCtx({ root });
      addAgent(mainCtx, root, 'impl-wt');
      const wtPath = worktreePath(mainCtx, 'impl-wt');
      upsertAgentState(mainCtx, { session_id: 'sess-1', persona: 'implementor', worktree_path: wtPath });

      // cwd = a worktree do agente; no win32, com case do drive letter
      // INVERTIDO de propósito (review c1, W1 — a comparação precisa de
      // case-fold; sem ele, `C:` vs `c:` quebrava a resolução do spoke).
      let cwd = wtPath;
      if (process.platform === 'win32' && /^[a-z]:/i.test(wtPath)) {
        const flipped = wtPath[0] === wtPath[0].toLowerCase()
          ? wtPath[0].toUpperCase()
          : wtPath[0].toLowerCase();
        cwd = flipped + wtPath.slice(1);
      }

      const ctx = makeCtx({ root: cwd, positional: ['175'], flags: { stage: 'review' } });
      const res = await checkpointPlugin.run(ctx);
      assert.equal(res.ok, true, `esperava ok:true, veio: ${res.message}`);
      assert.equal(res.spoke, 'implementor');

      // ancorado na principal — legível a partir do mainCtx
      const cp = readCheckpoint(mainCtx, 'implementor', 175);
      assert.ok(cp);
      assert.equal(cp.sections.pipelineState, 'review');
    });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── mailbox pendente embutido ──────────────────────────────────────────────

test('run: mensagens pendentes do mailbox do spoke entram na seção "Mailbox pendente"', async () => {
  const root = repoOnMaster('sync-ckpt-mailbox-');
  try {
    const ctx = makeCtx({ root, positional: ['175'], flags: { spoke: 'implementor' } });
    appendMessage(ctx, 'implementor', { from: 'orquestrador', type: 'task', content: 'revise o parse' });
    appendMessage(ctx, 'implementor', { from: 'pr-reviewer', type: 'review', content: 'needs_fixes c1' });

    const res = await checkpointPlugin.run(ctx);
    assert.equal(res.ok, true);
    assert.ok(res.details.some((d) => /2 mensagem/.test(d)));

    const cp = readCheckpoint(ctx, 'implementor', 175);
    assert.match(cp.sections.mailboxPending, /orquestrador \(task\): revise o parse/);
    assert.match(cp.sections.mailboxPending, /pr-reviewer \(review\): needs_fixes c1/);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── flags numéricas (review c1, I3) ────────────────────────────────────────

test('run: --note numérica (parseArgs converte p/ Number) não é descartada em silêncio', async () => {
  const root = repoOnMaster('sync-ckpt-numnote-');
  try {
    const ctx = makeCtx({ root, positional: ['175'], flags: { spoke: 'implementor', note: 42 } });
    const res = await checkpointPlugin.run(ctx);
    assert.equal(res.ok, true);
    const cp = readCheckpoint(ctx, 'implementor', 175);
    assert.equal(cp.sections.decisions, '42');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

/**
 * test/agent-provision-start.test.mjs — Auditoria das dependências do
 * `agent sync start`: validateName, canonicalAgentName, worktreePath,
 * requireDetachedMain, branchExists (via provision) e provisionWorktree.
 *
 * Cada teste de bug foi escrito para FALHAR antes do fix correspondente.
 * Rodar: cd packages/cli && node --test test/agent-provision-start.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { git } from '../src/lib/git.mjs';
import {
  validateName,
  canonicalAgentName,
  worktreePath,
  requireDetachedMain,
  branchExists,
} from '../src/agent/lib/worktree.mjs';
import { provisionWorktree } from '../src/agent/lib/provision.mjs';
import { createDefaultShellPort } from '../src/agent/lib/contracts/worktree-ports.mjs';
import { applyNodeModulesLinks } from '../src/agent/lib/node-modules-link.mjs';
import { parseIssueNumberFromBranch } from '../src/github/sync/pr.mjs';

const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

function initRepo(dir) {
  git(['init', '-q'], { cwd: dir });
  git(['config', 'user.email', 'test@example.com'], { cwd: dir });
  git(['config', 'user.name', 'Test'], { cwd: dir });
  git(['config', 'commit.gpgsign', 'false'], { cwd: dir });
  git(['checkout', '-q', '-b', 'master'], { cwd: dir, allowFail: true });
}

function commitFile(root, name, content, msg) {
  fsSync.writeFileSync(nodePath.join(root, name), content, 'utf8');
  git(['add', name], { cwd: root });
  git(['commit', '-q', '-m', msg], { cwd: root });
}

function repoOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  commitFile(root, 'a.txt', 'hello', 'init');
  return root;
}

function makeCtx(root, log = noopLog) {
  return {
    log,
    paths: { root },
    config: { agents: { worktreesDir: 'worktrees', integrationBranch: 'master', branchPrefix: 'agent/' } },
    args: { positional: [], flags: {}, dryRun: false },
  };
}

function cleanupWorktree(root, wtPath, branch) {
  if (wtPath) git(['worktree', 'remove', '--force', wtPath], { cwd: root, allowFail: true });
  if (branch) git(['branch', '-D', branch], { cwd: root, allowFail: true });
  git(['worktree', 'prune'], { cwd: root, allowFail: true });
}

// ─── validateName ─────────────────────────────────────────────────────────────

test('validateName: rejeita traversal e patologias (regressão)', () => {
  for (const bad of ['../x', 'a/b', '..', '.', '   ', '-foo', 'Foo', 'foo.', 'foo bar', 'foo_bar']) {
    assert.notEqual(validateName(bad), null, `deveria rejeitar ${JSON.stringify(bad)}`);
  }
  assert.equal(validateName('dashboard'), null);
  assert.equal(validateName('login-fix2'), null);
  assert.equal(validateName('42'), null);
});

test('validateName: rejeita nomes reservados do Windows (con/aux/nul/prn/comN/lptN)', () => {
  for (const bad of ['con', 'aux', 'nul', 'prn', 'com1', 'com9', 'lpt1', 'lpt9']) {
    assert.notEqual(validateName(bad), null, `deveria rejeitar reservado ${bad}`);
  }
});

test('validateName: rejeita nome longo demais para path (ENAMETOOLONG tardio)', () => {
  assert.notEqual(validateName('a'.repeat(200)), null);
});

// ─── canonicalAgentName ───────────────────────────────────────────────────────

test('canonicalAgentName: zeros à esquerda preservados e parseiam de volta (contrato)', () => {
  // "042" → "issue-042" (literal); parseIssueNumberFromBranch faz Number() → 42.
  // Codificado também em test/agent-start-naming.test.mjs (frente paralela).
  assert.equal(canonicalAgentName('042'), 'issue-042');
  assert.equal(canonicalAgentName('000'), 'issue-000');
  assert.equal(parseIssueNumberFromBranch(`agent/${canonicalAgentName('042')}`), 42);
});

test('canonicalAgentName: trim consistente (retorna a string aparada, não a crua)', () => {
  assert.equal(canonicalAgentName(' 42 '), 'issue-42');
  assert.equal(canonicalAgentName(' issue-42 '), 'issue-42');
  assert.equal(canonicalAgentName(' dashboard '), 'dashboard');
  assert.equal(canonicalAgentName('42x'), '42x');
  assert.equal(canonicalAgentName('issue-42'), 'issue-42');
});

// ─── worktreePath ─────────────────────────────────────────────────────────────

test('worktreePath: resultado sempre dentro de worktrees/ (lança se escapar)', () => {
  const root = tmpDir('wtpath-');
  try {
    const ctx = makeCtx(root);
    assert.ok(worktreePath(ctx, 'foo').startsWith(nodePath.join(root, 'worktrees')));
    for (const bad of ['../evil', '..', '.', '', nodePath.join(os.tmpdir(), 'evil-abs')]) {
      assert.throws(() => worktreePath(ctx, bad), /worktreePath|escapa|dentro/i, `deveria lançar p/ ${JSON.stringify(bad)}`);
    }
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── requireDetachedMain ──────────────────────────────────────────────────────

test('requireDetachedMain: shape do bloqueio é {ok:false,message,fix_hint}', () => {
  const root = repoOnMaster('rq-shape-');
  try {
    const res = requireDetachedMain(makeCtx(root));
    assert.equal(res.ok, false);
    assert.equal(typeof res.message, 'string');
    assert.equal(typeof res.fix_hint, 'string');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('requireDetachedMain: dir principal attached (case diferente no Windows) bloqueia', { skip: process.platform !== 'win32' }, () => {
  const root = repoOnMaster('rq-case-');
  try {
    const lower = root.toLowerCase();
    assert.notEqual(lower, root);
    const res = requireDetachedMain(makeCtx(lower));
    assert.equal(res?.ok, false, 'attached em master deve bloquear mesmo com case diferente');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── provisionWorktree ────────────────────────────────────────────────────────

test('provisionWorktree: falha ao gravar .agent-owner vira AVISO visível (nunca mudo)', async () => {
  const root = repoOnMaster('prov-owner-');
  const warnings = [];
  const log = { ...noopLog, warn(m) { warnings.push(String(m)); } };
  const base = createDefaultShellPort();
  const shellPort = {
    ...base,
    async writeFile(p, content, enc) {
      if (String(p).endsWith('.agent-owner')) throw new Error('disco cheio (mock)');
      return base.writeFile(p, content, enc);
    },
  };
  let result;
  try {
    result = await provisionWorktree(makeCtx(root, log), {
      name: 'ownertest', branch: 'agent/ownertest', base: 'master', task: 't',
      noSync: true, noEnv: true, noNodeModules: true, install: false,
    }, { shellPort });
    assert.equal(result.ok, true);
    assert.ok(result.details.some((d) => /agent-owner/i.test(d) && /AVISO/i.test(d)),
      `details deve avisar do .agent-owner: ${JSON.stringify(result.details)}`);
    assert.ok(warnings.some((w) => /agent-owner/i.test(w)), 'log.warn deve citar o .agent-owner');
  } finally {
    cleanupWorktree(root, result?.path, 'agent/ownertest');
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('provisionWorktree: --no-sync registra base local possivelmente stale nos details', async () => {
  const root = repoOnMaster('prov-nosync-');
  let result;
  try {
    result = await provisionWorktree(makeCtx(root), {
      name: 'nosynctest', branch: 'agent/nosynctest', task: 't',
      noSync: true, noEnv: true, noNodeModules: true, install: false,
    });
    assert.equal(result.ok, true, result.message);
    assert.ok(result.details.some((d) => /--no-sync|sem fetch/i.test(d) && /stale|desatualizad/i.test(d)),
      `details deve sinalizar base local sem sync: ${JSON.stringify(result.details)}`);
  } finally {
    cleanupWorktree(root, result?.path, 'agent/nosynctest');
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('provisionWorktree: base explícita vazia ou inexistente falha claro, sem criar nada', async () => {
  const root = repoOnMaster('prov-base-');
  try {
    const rEmpty = await provisionWorktree(makeCtx(root), {
      name: 'emptybase', branch: 'agent/emptybase', base: '   ', task: '',
      noSync: true, noEnv: true, noNodeModules: true, install: false,
    });
    assert.equal(rEmpty.ok, false);
    assert.match(rEmpty.message, /base/i);
    assert.equal(branchExists(makeCtx(root), 'agent/emptybase'), false);

    const rMissing = await provisionWorktree(makeCtx(root), {
      name: 'missingbase', branch: 'agent/missingbase', base: 'ref-que-nao-existe', task: '',
      noSync: true, noEnv: true, noNodeModules: true, install: false,
    });
    assert.equal(rMissing.ok, false);
    assert.match(rMissing.message, /base|ref-que-nao-existe/i);
    assert.ok(rMissing.fix_hint, 'deve trazer fix_hint');
    assert.equal(branchExists(makeCtx(root), 'agent/missingbase'), false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('provisionWorktree: wtPath fora de worktrees/ é recusado (nada criado)', async () => {
  const root = repoOnMaster('prov-escape-');
  const outside = tmpDir('prov-outside-');
  const evilPath = nodePath.join(outside, 'evil-wt');
  try {
    const result = await provisionWorktree(makeCtx(root), {
      name: 'eviltest', branch: 'agent/eviltest', wtPath: evilPath, base: 'master', task: '',
      noSync: true, noEnv: true, noNodeModules: true, install: false,
    });
    assert.equal(result.ok, false, 'wtPath fora de worktrees/ deve ser recusado');
    assert.equal(fsSync.existsSync(evilPath), false, 'nada deve ser criado fora');
    assert.equal(branchExists(makeCtx(root), 'agent/eviltest'), false);
  } finally {
    cleanupWorktree(root, evilPath, 'agent/eviltest');
    fsSync.rmSync(root, { recursive: true, force: true });
    fsSync.rmSync(outside, { recursive: true, force: true });
  }
});

test('provisionWorktree: nome com traversal (sem wtPath) é recusado', async () => {
  const root = repoOnMaster('prov-trav-');
  const evilPath = nodePath.join(root, 'evil2');
  try {
    const result = await provisionWorktree(makeCtx(root), {
      name: '../evil2', branch: 'agent/evil2', base: 'master', task: '',
      noSync: true, noEnv: true, noNodeModules: true, install: false,
    });
    assert.equal(result.ok, false);
    assert.equal(fsSync.existsSync(evilPath), false, 'worktree não pode nascer fora de worktrees/');
  } finally {
    cleanupWorktree(root, evilPath, 'agent/evil2');
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('provisionWorktree: branch remota homônima não-ancestral bloqueia antes de criar', async () => {
  const root = repoOnMaster('prov-remote-');
  let result;
  try {
    // Commit extra só na "branch remota" (origin/agent/remotetest -> C2, filho de master-tip C1)
    git(['checkout', '-q', '-b', 'agent/remotetest'], { cwd: root });
    commitFile(root, 'remote.txt', 'remote work', 'remote commit');
    const remoteTip = git(['rev-parse', 'HEAD'], { cwd: root }).stdout.trim();
    git(['checkout', '-q', 'master'], { cwd: root });
    git(['branch', '-D', 'agent/remotetest'], { cwd: root });
    git(['update-ref', 'refs/remotes/origin/agent/remotetest', remoteTip], { cwd: root });
    assert.equal(branchExists(makeCtx(root), 'agent/remotetest'), false, 'só existe remote-tracking');

    result = await provisionWorktree(makeCtx(root), {
      name: 'remotetest', branch: 'agent/remotetest', base: 'master', task: '',
      noSync: true, noEnv: true, noNodeModules: true, install: false,
    });
    assert.equal(result.ok, false, `deve bloquear: ${JSON.stringify(result).slice(0, 300)}`);
    assert.match(result.message, /remov|origin/i);
    assert.equal(branchExists(makeCtx(root), 'agent/remotetest'), false, 'branch local não deve ser criada');
  } finally {
    cleanupWorktree(root, result?.path, 'agent/remotetest');
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('provisionWorktree: branch remota homônima ancestral da base NÃO bloqueia', async () => {
  const root = repoOnMaster('prov-remote-ok-');
  let result;
  try {
    const tip = git(['rev-parse', 'master'], { cwd: root }).stdout.trim();
    git(['update-ref', 'refs/remotes/origin/agent/ancestral', tip], { cwd: root });
    result = await provisionWorktree(makeCtx(root), {
      name: 'ancestral', branch: 'agent/ancestral', base: 'master', task: '',
      noSync: true, noEnv: true, noNodeModules: true, install: false,
    });
    assert.equal(result.ok, true, result.message);
  } finally {
    cleanupWorktree(root, result?.path, 'agent/ancestral');
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('provisionWorktree: .env que é diretório na raiz vira AVISO (não quebra, não some mudo)', async () => {
  const root = repoOnMaster('prov-envdir-');
  fsSync.mkdirSync(nodePath.join(root, '.env'));
  let result;
  try {
    result = await provisionWorktree(makeCtx(root), {
      name: 'envdirtest', branch: 'agent/envdirtest', base: 'master', task: '',
      noSync: true, noEnv: false, noNodeModules: true, install: false,
    });
    assert.equal(result.ok, true, result.message);
    assert.ok(result.details.some((d) => /\.env/.test(d) && /AVISO/i.test(d)),
      `details deve avisar da cópia de .env: ${JSON.stringify(result.details)}`);
  } finally {
    cleanupWorktree(root, result?.path, 'agent/envdirtest');
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('provisionWorktree: raiz do repo com case diferente (Windows) não é falso hard-fail de âncora', { skip: process.platform !== 'win32' }, async () => {
  const root = repoOnMaster('prov-case-');
  const lower = root.toLowerCase();
  assert.notEqual(lower, root);
  let result;
  try {
    result = await provisionWorktree(makeCtx(lower), {
      name: 'casetest', branch: 'agent/casetest', base: 'master', task: '',
      noSync: true, noEnv: true, noNodeModules: true, install: false,
    });
    assert.equal(result.ok, true, result.message);
  } finally {
    cleanupWorktree(root, result?.path, 'agent/casetest');
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── node_modules pré-existente na worktree (hipótese 7: nunca apagar o real) ─

test('applyNodeModulesLinks: node_modules real/arquivo na worktree é preservado (skip)', () => {
  const main = tmpDir('nm-main-');
  const wt = tmpDir('nm-wt-');
  try {
    fsSync.mkdirSync(nodePath.join(main, 'node_modules'));
    // caso 1: diretório real com sentinela
    fsSync.mkdirSync(nodePath.join(wt, 'node_modules'));
    fsSync.writeFileSync(nodePath.join(wt, 'node_modules', 'sentinel.txt'), 'keep', 'utf8');
    let res = applyNodeModulesLinks(main, wt, ['']);
    assert.deepEqual(res.skipped, ['']);
    assert.equal(fsSync.readFileSync(nodePath.join(wt, 'node_modules', 'sentinel.txt'), 'utf8'), 'keep');
    // caso 2: arquivo comum no lugar de node_modules
    fsSync.rmSync(nodePath.join(wt, 'node_modules'), { recursive: true, force: true });
    fsSync.writeFileSync(nodePath.join(wt, 'node_modules'), 'not a dir', 'utf8');
    res = applyNodeModulesLinks(main, wt, ['']);
    assert.deepEqual(res.skipped, ['']);
    assert.equal(fsSync.readFileSync(nodePath.join(wt, 'node_modules'), 'utf8'), 'not a dir');
  } finally {
    fsSync.rmSync(main, { recursive: true, force: true });
    fsSync.rmSync(wt, { recursive: true, force: true });
  }
});

/**
 * test/detached-main-gate.test.mjs — Gate master-fixo: agentes só trabalham
 * detached no topo da integration branch.
 *
 * Rodar: node --test packages/cli/test/detached-main-gate.test.mjs
 * Tudo offline: repos git temporários, sem rede.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { git } from '../src/lib/git.mjs';
import { requireDetachedMain } from '../src/agent/lib/worktree.mjs';
import githubSyncStart from '../src/github/sync/start.mjs';
import agentSyncStart from '../src/agent/sync/start.mjs';

const SCRIPTS_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');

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

function makeCtx({ root, flags = {}, positional = [], config = {} }) {
  return {
    log: noopLog,
    paths: { root, scripts: SCRIPTS_DIR },
    config,
    args: { positional, flags, dryRun: flags['dry-run'] === true },
  };
}

/** Repo com branch master e um commit; HEAD attached em master. */
function repoOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  return root;
}

function isDetached(root) {
  return !git(['symbolic-ref', '-q', 'HEAD'], { cwd: root, allowFail: true }).ok;
}

// ─── requireDetachedMain ──────────────────────────────────────────────────────

test('requireDetachedMain: worktree isolada sempre permite', () => {
  const mainRoot = repoOnMaster('detached-isolated-main-');
  const wtRoot = tmpDir('detached-isolated-wt-');
  try {
    // Worktree isolada a partir de master
    git(['worktree', 'add', '--detach', wtRoot, 'master'], { cwd: mainRoot });

    const ctx = makeCtx({ root: wtRoot });
    assert.equal(requireDetachedMain(ctx), null);
  } finally {
    fsSync.rmSync(mainRoot, { recursive: true, force: true });
    fsSync.rmSync(wtRoot, { recursive: true, force: true });
  }
});

test('requireDetachedMain: dir principal detached no topo de master permite', () => {
  const root = repoOnMaster('detached-ok-');
  try {
    git(['checkout', '--detach', 'master'], { cwd: root });
    assert.equal(isDetached(root), true);

    const ctx = makeCtx({ root });
    assert.equal(requireDetachedMain(ctx), null);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('requireDetachedMain: dir principal attached em master bloqueia', () => {
  const root = repoOnMaster('detached-attached-');
  try {
    assert.equal(isDetached(root), false);

    const ctx = makeCtx({ root });
    const res = requireDetachedMain(ctx);
    assert.equal(res?.ok, false);
    assert.match(res?.message, /está na branch/i);
    assert.match(res?.fix_hint, /sync detach/i);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('requireDetachedMain: dir principal detached em commit antigo bloqueia', () => {
  const root = repoOnMaster('detached-behind-');
  try {
    // Cria segundo commit em master
    fsSync.writeFileSync(nodePath.join(root, 'b.txt'), 'world', 'utf8');
    git(['add', 'b.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'second'], { cwd: root });

    // Volta para o primeiro commit (detached, mas não no topo)
    const firstSha = git(['rev-parse', 'master~1'], { cwd: root }).stdout.trim();
    git(['checkout', '--detach', firstSha], { cwd: root });
    assert.equal(isDetached(root), true);

    const ctx = makeCtx({ root });
    const res = requireDetachedMain(ctx);
    assert.equal(res?.ok, false);
    assert.match(res?.message, /não no topo de master/i);
    assert.match(res?.fix_hint, /sync detach/i);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('requireDetachedMain: force=true permite e loga warn', () => {
  const root = repoOnMaster('detached-force-');
  const warnings = [];
  const log = {
    ...noopLog,
    warn(msg) {
      warnings.push(msg);
    },
  };
  try {
    assert.equal(isDetached(root), false);

    const ctx = { ...makeCtx({ root }), log };
    assert.equal(requireDetachedMain(ctx, { force: true }), null);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /ignorado via --force/i);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── Integração com sync start ────────────────────────────────────────────────

test('agent sync start: bloqueia quando dir principal attached em master', async () => {
  const root = repoOnMaster('agent-start-attached-');
  try {
    assert.equal(isDetached(root), false);

    const ctx = makeCtx({ root, positional: ['foo'] });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, false);
    assert.match(res.message, /está na branch/i);
    assert.match(res.fix_hint, /sync detach/i);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('agent sync start: permite quando dir principal detached em master', async () => {
  const root = repoOnMaster('agent-start-detached-');
  try {
    git(['checkout', '--detach', 'master'], { cwd: root });
    assert.equal(isDetached(root), true);

    const ctx = makeCtx({ root, positional: ['bar'] });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, true);
    assert.ok(res.agent);
    assert.equal(res.agent.branch, 'agent/bar');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('github sync start: bloqueia quando dir principal attached em master', async () => {
  const root = repoOnMaster('github-start-attached-');
  try {
    assert.equal(isDetached(root), false);

    // Token dummy para passar pelo auth sem rede.
    const prevToken = process.env.GH_TOKEN;
    process.env.GH_TOKEN = 'dummy';
    try {
      // Passa --here para forçar modo in-place (onde o gate se aplica)
      const ctx = makeCtx({ root, positional: ['999'], flags: { here: true } });
      const res = await githubSyncStart.run(ctx);
      assert.equal(res.ok, false);
      assert.match(res.message, /está na branch/i);
      assert.match(res.fix_hint, /sync detach/i);
    } finally {
      if (prevToken === undefined) delete process.env.GH_TOKEN;
      else process.env.GH_TOKEN = prevToken;
    }
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── Lacunas de contrato: --force, commit aleatório, árvore suja ─────────────
// Contrato em src/agent/lib/worktree.mjs:312-359 (requireDetachedMain):
// attached em QUALQUER branch bloqueia; detached fora do topo bloqueia;
// --force é o escape hatch (warn) nos dois casos; o gate NÃO inspeciona
// sujeira da working tree (o docblock :297-310 só promete attachment+topo).

function repoAttachedOnFeature(prefix) {
  const root = repoOnMaster(prefix);
  git(['checkout', '-q', '-b', 'feature-x'], { cwd: root });
  return root;
}

/** Repo em que master avança e o HEAD fica detached num commit de branch lateral. */
function repoDetachedAtRandomCommit(prefix) {
  const root = repoOnMaster(prefix);
  git(['checkout', '-q', '-b', 'side'], { cwd: root });
  fsSync.writeFileSync(nodePath.join(root, 'side.txt'), 'side', 'utf8');
  git(['add', 'side.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'side commit'], { cwd: root });
  const sideSha = git(['rev-parse', 'HEAD'], { cwd: root }).stdout.trim();
  git(['checkout', '--detach', sideSha], { cwd: root });
  git(['checkout', '-q', 'master'], { cwd: root });
  git(['checkout', '--detach', sideSha], { cwd: root });
  return { root, sideSha };
}

test('requireDetachedMain: attached em branch que NÃO é master também bloqueia', () => {
  const root = repoAttachedOnFeature('detached-attached-feature-');
  try {
    assert.equal(isDetached(root), false);
    const res = requireDetachedMain(makeCtx({ root }));
    assert.equal(res?.ok, false);
    assert.match(res?.message, /está na branch "feature-x"/i);
    assert.match(res?.fix_hint, /sync detach/i);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('requireDetachedMain: --force com dir principal EM branch (feature-x) permite e avisa', () => {
  const root = repoAttachedOnFeature('detached-force-feature-');
  const warnings = [];
  const log = { ...noopLog, warn(msg) { warnings.push(msg); } };
  try {
    assert.equal(isDetached(root), false);
    assert.equal(requireDetachedMain({ ...makeCtx({ root }), log }, { force: true }), null);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /ignorado via --force/i);
    assert.match(warnings[0], /feature-x/);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('requireDetachedMain: HEAD detached em commit aleatório (fora de master) bloqueia', () => {
  const { root, sideSha } = repoDetachedAtRandomCommit('detached-random-');
  try {
    assert.equal(isDetached(root), true);
    assert.equal(git(['rev-parse', 'HEAD'], { cwd: root }).stdout.trim(), sideSha);
    // sanity: o commit nem é ancestral de master (não é só "atrás", é divergente)
    assert.equal(git(['merge-base', '--is-ancestor', sideSha, 'master'], { cwd: root, allowFail: true }).ok, false);
    const res = requireDetachedMain(makeCtx({ root }));
    assert.equal(res?.ok, false);
    assert.match(res?.message, /não no topo de master/i);
    assert.match(res?.fix_hint, /sync detach/i);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('requireDetachedMain: --force permite detached fora do topo (commit aleatório) e avisa', () => {
  const { root } = repoDetachedAtRandomCommit('detached-force-random-');
  const warnings = [];
  const log = { ...noopLog, warn(msg) { warnings.push(msg); } };
  try {
    assert.equal(requireDetachedMain({ ...makeCtx({ root }), log }, { force: true }), null);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /ignorado via --force/i);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('requireDetachedMain: --force NÃO avisa quando o gate já permite (detached no topo)', () => {
  const root = repoOnMaster('detached-force-attop-');
  const warnings = [];
  const log = { ...noopLog, warn(msg) { warnings.push(msg); } };
  try {
    git(['checkout', '--detach', 'master'], { cwd: root });
    assert.equal(requireDetachedMain({ ...makeCtx({ root }), log }, { force: true }), null);
    assert.equal(warnings.length, 0);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('requireDetachedMain: árvore suja NÃO bloqueia (gate só olha attachment+topo)', () => {
  const root = repoOnMaster('detached-dirty-');
  try {
    git(['checkout', '--detach', 'master'], { cwd: root });
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'modified-dirty', 'utf8');
    fsSync.writeFileSync(nodePath.join(root, 'untracked.txt'), 'new', 'utf8');
    assert.notEqual(git(['status', '--porcelain'], { cwd: root }).stdout.trim(), '');
    assert.equal(requireDetachedMain(makeCtx({ root })), null);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('agent sync start: --force com dir principal EM branch permite criar o agente', async () => {
  const root = repoAttachedOnFeature('agent-start-force-');
  try {
    assert.equal(isDetached(root), false);
    const ctx = makeCtx({ root, positional: ['forcebar'], flags: { force: true, 'no-sync': true } });
    const res = await agentSyncStart.run(ctx);
    assert.equal(res.ok, true, res.message);
    assert.equal(res.agent.branch, 'agent/forcebar');
  } finally {
    git(['worktree', 'remove', '--force', nodePath.join(root, 'worktrees', 'forcebar')], { cwd: root, allowFail: true });
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('github sync start: --here --force com dir principal EM branch passa pelo gate', async () => {
  const root = repoAttachedOnFeature('github-start-force-');
  try {
    assert.equal(isDetached(root), false);
    const prevToken = process.env.GH_TOKEN;
    process.env.GH_TOKEN = 'dummy';
    try {
      const ctx = makeCtx({ root, positional: ['999'], flags: { here: true, force: true } });
      const res = await githubSyncStart.run(ctx);
      // A issue #999 não existe, então falha depois do gate — igual ao caso detached.
      assert.equal(res.ok, false);
      assert.doesNotMatch(res.message, /está na branch/i);
    } finally {
      if (prevToken === undefined) delete process.env.GH_TOKEN;
      else process.env.GH_TOKEN = prevToken;
    }
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('github sync start: permite quando dir principal detached em master', async () => {
  const root = repoOnMaster('github-start-detached-');
  try {
    git(['checkout', '--detach', 'master'], { cwd: root });
    assert.equal(isDetached(root), true);

    const prevToken = process.env.GH_TOKEN;
    process.env.GH_TOKEN = 'dummy';
    try {
      const ctx = makeCtx({ root, positional: ['999'] });
      // A issue #999 não existe, então vai falhar depois do gate (resolveIssueRef),
      // mas isso prova que o gate passou.
      const res = await githubSyncStart.run(ctx);
      assert.equal(res.ok, false);
      assert.doesNotMatch(res.message, /attached/i);
    } finally {
      if (prevToken === undefined) delete process.env.GH_TOKEN;
      else process.env.GH_TOKEN = prevToken;
    }
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

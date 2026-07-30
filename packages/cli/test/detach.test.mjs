/**
 * Testes do plugin `agent sync detach` (modelo master-fixo).
 * Rodar: `node --test` em scripts/  (offline, repos git temporários).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import detach from '../src/agent/sync/detach.mjs';
import { git } from '../src/lib/git.mjs';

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
/** Repo na branch master com um commit. */
function repoOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  return root;
}
const isDetached = (root) => !git(['symbolic-ref', '-q', 'HEAD'], { cwd: root, allowFail: true }).ok;

test('detach: recusa quando a branch de integração não existe localmente', async () => {
  const root = tmpDir('detach-nomaster-');
  try {
    initRepo(root);
    // Cria a branch inicial como "main" (não master) e commita.
    git(['checkout', '-q', '-b', 'main'], { cwd: root, allowFail: true });
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'x', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'init'], { cwd: root });

    const r = await detach.run(makeCtx({ root }));
    assert.equal(r.ok, false);
    assert.match(r.message, /não existe localmente/i);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detach: na branch master limpa → detacha no topo de master', async () => {
  const root = repoOnMaster('detach-attached-');
  try {
    assert.equal(isDetached(root), false); // começa attached em master
    const masterSha = git(['rev-parse', 'master'], { cwd: root }).stdout;

    const r = await detach.run(makeCtx({ root }));
    assert.equal(r.ok, true);
    assert.equal(r.changed, true);
    assert.equal(isDetached(root), true);
    assert.equal(git(['rev-parse', 'HEAD'], { cwd: root }).stdout, masterSha);
    // O ref master continua existindo (só não está checked-out).
    assert.ok(git(['show-ref', '--verify', '--quiet', 'refs/heads/master'], { cwd: root, allowFail: true }).ok);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detach: idempotente → 2ª chamada é no-op', async () => {
  const root = repoOnMaster('detach-idem-');
  try {
    await detach.run(makeCtx({ root }));
    const r2 = await detach.run(makeCtx({ root }));
    assert.equal(r2.ok, true);
    assert.equal(r2.changed, false);
    assert.match(r2.message, /já está detached/i);
    assert.equal(isDetached(root), true);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detach: árvore suja → recusa (não clobbera)', async () => {
  const root = repoOnMaster('detach-dirty-');
  try {
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'dirty', 'utf8');
    const r = await detach.run(makeCtx({ root }));
    assert.equal(r.ok, false);
    assert.match(r.message, /suja/i);
    assert.equal(isDetached(root), false); // não mexeu no HEAD
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detach --dry-run: descreve sem mexer no HEAD', async () => {
  const root = repoOnMaster('detach-dry-');
  try {
    const r = await detach.run(makeCtx({ root, flags: { 'dry-run': true } }));
    assert.equal(r.ok, true);
    assert.equal(r.dry_run, true);
    assert.equal(r.changed, false);
    assert.equal(isDetached(root), false); // dry-run não detacha
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

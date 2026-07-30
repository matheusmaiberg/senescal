/**
 * Testes de mainDirAttachment (agent/lib/worktree.mjs) e do advisory de
 * `agent check status` quando o dir principal está attached (modelo master-fixo).
 * Rodar: node --test packages/cli/test/agent-check-status-attached.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { mainDirAttachment } from '../src/agent/lib/worktree.mjs';
import status from '../src/agent/check/status.mjs';
import { git } from '../src/lib/git.mjs';

const SCRIPTS_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');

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
    log: { info() {}, warn() {}, error() {}, success() {}, debug() {} },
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

test('mainDirAttachment: attached em master -> known+attached+holdsIntegration', () => {
  const root = repoOnMaster('mda-attached-');
  try {
    const r = mainDirAttachment(makeCtx({ root }));
    assert.deepEqual(r, { known: true, attached: true, branch: 'master', holdsIntegration: true });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('mainDirAttachment: attached numa branch que NÃO é a integração -> attached, holdsIntegration false', () => {
  const root = repoOnMaster('mda-otherbranch-');
  try {
    git(['checkout', '-q', '-b', 'feat/x'], { cwd: root });
    const r = mainDirAttachment(makeCtx({ root }));
    assert.equal(r.attached, true);
    assert.equal(r.branch, 'feat/x');
    assert.equal(r.holdsIntegration, false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('mainDirAttachment: detached -> attached false, branch null', () => {
  const root = repoOnMaster('mda-detached-');
  try {
    git(['checkout', '-q', '--detach', 'HEAD'], { cwd: root });
    const r = mainDirAttachment(makeCtx({ root }));
    assert.deepEqual(r, { known: true, attached: false, branch: null, holdsIntegration: false });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('agent check status: sem agentes + dir principal attached em master -> ok:true, advisory ATTACHED em details, main_dir exposto', async () => {
  const root = repoOnMaster('status-attached-');
  try {
    const r = await status.run(makeCtx({ root }));
    assert.equal(r.ok, true);
    assert.equal(r.main_dir.holdsIntegration, true);
    assert.ok(r.details.some((d) => /ATTACHED/.test(d)), `esperava linha ATTACHED em details: ${JSON.stringify(r.details)}`);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('agent check status: dir principal detached -> sem advisory (silêncio no caso normal)', async () => {
  const root = repoOnMaster('status-detached-');
  try {
    git(['checkout', '-q', '--detach', 'HEAD'], { cwd: root });
    const r = await status.run(makeCtx({ root }));
    assert.equal(r.ok, true);
    assert.equal(r.main_dir.attached, false);
    assert.ok(!r.details.some((d) => /ATTACHED/.test(d)));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

/**
 * Testes do módulo `src/agent/sync/ide-merge-hooks.mjs` (#308).
 *
 * Este é o módulo que `done.mjs` chama EXPLICITAMENTE antes/depois do
 * `gh pr merge`. Testa o mecanismo PRINCIPAL do detach/reattach — não os hooks
 * git (que só disparam em `git merge` local, nunca em `gh pr merge`).
 *
 * Fluxos cobertos:
 *   1. preMergeDetach: detach quando IDE em master com árvore limpa
 *   2. preMergeDetach: skip quando marker.branch !== integ (IDE em outra branch deliberadamente)
 *   3. preMergeDetach: no-op quando marker não existe
 *   4. preMergeDetach: skip quando IDE suja
 *   5. postMergeReattach: re-attach após detach
 *   6. postMergeReattach: skip quando marker.branch !== integ
 *   7. postMergeReattach: preserva editor
 *   8. Ciclo completo: preMergeDetach → postMergeReattach (simula done.mjs)
 *   9. Integração: preMergeDetach permite detachAtRef funcionar (a falha original sem o detach)
 *
 * Rodar: `cd packages/cli && node --test test/ide-merge-hooks.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { git } from '../src/lib/git.mjs';
import {
  preMergeDetach,
  postMergeReattach,
  readIdeMarker,
  writeIdeMarker,
  currentBranch,
} from '../src/agent/sync/ide-merge-hooks.mjs';

const MARKER_REL = nodePath.join('.prismanage', 'ide-worktree.json');

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

function initRepo(dir) {
  git(['init', '-q', '-b', 'master'], { cwd: dir });
  git(['config', 'user.email', 'test@example.com'], { cwd: dir });
  git(['config', 'user.name', 'Test'], { cwd: dir });
  git(['config', 'commit.gpgsign', 'false'], { cwd: dir });
}

/**
 * Repo com 1 commit, detached no topo de master (modelo master-fixo) +
 * worktree IDE em `worktrees/ide` com checkout de master. Retorna { root, idePath }.
 */
function repoWithIdeWorktree(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  // Detacha o root no topo de master (modelo master-fixo).
  git(['checkout', '--detach', 'HEAD'], { cwd: root });

  // Cria a worktree IDE em worktrees/ide com checkout de master.
  const idePath = nodePath.join(root, 'worktrees', 'ide');
  git(['worktree', 'add', idePath, 'master'], { cwd: root });

  // Grava o marker.
  fsSync.mkdirSync(nodePath.join(root, '.prismanage'), { recursive: true });
  fsSync.writeFileSync(
    nodePath.join(root, MARKER_REL),
    JSON.stringify({ path: idePath, branch: 'master' }, null, 2) + '\n',
    'utf-8',
  );

  return { root, idePath };
}

// ─── preMergeDetach ─────────────────────────────────────────────────────────

test('preMergeDetach: detach quando IDE em master (integ) e árvore limpa', () => {
  const { root, idePath } = repoWithIdeWorktree('pre-detach-ok-');

  assert.equal(currentBranch(idePath), 'master');

  const result = preMergeDetach(root, 'master');
  assert.equal(result.ok, true);
  assert.equal(result.action, 'detached');

  // IDE está detached (liberou o ref master).
  assert.equal(currentBranch(idePath), null);
});

test('preMergeDetach: skip quando marker.branch !== integ', () => {
  const { root, idePath } = repoWithIdeWorktree('pre-detach-mismatch-');

  // Marker aponta para 'develop' mas IDE está em 'master'.
  writeIdeMarker(root, { path: nodePath.join(root, 'worktrees', 'ide'), branch: 'develop' });

  const result = preMergeDetach(root, 'master');
  assert.equal(result.ok, true);
  assert.equal(result.action, 'skipped');
  assert.match(result.message, /marker\.branch=develop !== integ=master/);

  // IDE continua em master (não detachou).
  assert.equal(currentBranch(idePath), 'master');
});

test('preMergeDetach: no-op quando marker não existe', () => {
  const root = tmpDir('pre-detach-no-marker-');
  initRepo(root);
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'x', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });

  const result = preMergeDetach(root, 'master');
  assert.equal(result.ok, true);
  assert.equal(result.action, 'none');
});

test('preMergeDetach: skip quando IDE tem árvore suja', () => {
  const { root, idePath } = repoWithIdeWorktree('pre-detach-dirty-');

  fsSync.writeFileSync(nodePath.join(idePath, 'dirty.txt'), 'sujeira', 'utf8');

  const result = preMergeDetach(root, 'master');
  assert.equal(result.ok, true);
  assert.equal(result.action, 'skipped');
  assert.match(result.message, /suja/i);

  // IDE continua em master.
  assert.equal(currentBranch(idePath), 'master');
});

test('preMergeDetach: default integ é master', () => {
  const { root, idePath } = repoWithIdeWorktree('pre-detach-default-');

  const result = preMergeDetach(root); // sem integ → default 'master'
  assert.equal(result.action, 'detached');
  assert.equal(currentBranch(idePath), null);
});

// ─── postMergeReattach ──────────────────────────────────────────────────────

test('postMergeReattach: re-attach da IDE após detach', () => {
  const { root, idePath } = repoWithIdeWorktree('post-reattach-ok-');

  git(['checkout', '--detach', 'HEAD'], { cwd: idePath });
  assert.equal(currentBranch(idePath), null);

  const result = postMergeReattach(root, 'master');
  assert.equal(result.ok, true);
  assert.equal(result.action, 'reattached');
  assert.equal(currentBranch(idePath), 'master');

  const marker = readIdeMarker(root);
  assert.equal(marker.branch, 'master');
});

test('postMergeReattach: skip quando marker.branch !== integ', () => {
  const { root, idePath } = repoWithIdeWorktree('post-reattach-mismatch-');

  writeIdeMarker(root, { path: idePath, branch: 'develop' });

  const result = postMergeReattach(root, 'master');
  assert.equal(result.ok, true);
  assert.equal(result.action, 'skipped');
  assert.match(result.message, /marker\.branch=develop !== integ=master/);
});

test('postMergeReattach: preserva campo editor', () => {
  const { root, idePath } = repoWithIdeWorktree('post-reattach-editor-');

  writeIdeMarker(root, { path: idePath, branch: 'master', editor: 'vscode' });
  git(['checkout', '--detach', 'HEAD'], { cwd: idePath });

  const result = postMergeReattach(root, 'master');
  assert.equal(result.action, 'reattached');

  const marker = readIdeMarker(root);
  assert.equal(marker.editor, 'vscode');
  assert.equal(marker.branch, 'master');
});

// ─── Ciclo completo (simula done.mjs) ───────────────────────────────────────

test('ciclo: preMergeDetach + postMergeReattach (simula fluxo done.mjs)', () => {
  const { root, idePath } = repoWithIdeWorktree('ciclo-done-');

  // Antes: IDE em master.
  assert.equal(currentBranch(idePath), 'master');

  // Feito por done.mjs ANTES do `gh pr merge`:
  const pre = preMergeDetach(root, 'master');
  assert.equal(pre.action, 'detached');
  assert.equal(currentBranch(idePath), null);

  // ... aqui o done.mjs faria gh pr merge + fetch + detachAtRef ...

  // Feito por done.mjs DEPOIS do detachAtRef:
  const post = postMergeReattach(root, 'master');
  assert.equal(post.action, 'reattached');
  assert.equal(currentBranch(idePath), 'master');
});

// ─── Integração: preMergeDetach libera ref para git branch -f ───────────────
//
// Este é o cenário REAL que o review c1 identificou como falha: sem o
// preMergeDetach, `git branch -f master origin/master` (dentro de detachAtRef)
// falha com "branch is checked out in worktree" porque a IDE tem master.

test('integração: preMergeDetach permite git branch -f (evita "checked out in worktree")', () => {
  const { root, idePath } = repoWithIdeWorktree('integ-branch-f-');

  // Avançar master (via IDE, que tem master checked out).
  git(['checkout', 'master'], { cwd: idePath });
  fsSync.writeFileSync(nodePath.join(idePath, 'b.txt'), 'new', 'utf8');
  git(['add', 'b.txt'], { cwd: idePath });
  git(['commit', '-q', '-m', 'new commit on master'], { cwd: idePath });
  const newSha = git(['rev-parse', 'HEAD'], { cwd: idePath }).stdout.trim();

  // Root já está detached (repoWithIdeWorktree detaches).
  assert.equal(currentBranch(root), null);

  // SEM preMergeDetach: `git branch -f master <newSha>` falha porque a IDE
  // tem master checked out ("branch is checked out in worktree").
  const branchFWithoutDetach = git(['branch', '-f', 'master', newSha], { cwd: root, allowFail: true });
  assert.equal(branchFWithoutDetach.ok, false, 'sem detach da IDE, git branch -f deve falhar');
  assert.match(branchFWithoutDetach.stderr, /checked out in worktree|is being used by|used by worktree/i);

  // COM preMergeDetach: IDE é detached, agora git branch -f funciona.
  const pre = preMergeDetach(root, 'master');
  assert.equal(pre.action, 'detached');
  assert.equal(currentBranch(idePath), null); // IDE liberou o ref

  const branchFWithDetach = git(['branch', '-f', 'master', newSha], { cwd: root, allowFail: true });
  assert.equal(branchFWithDetach.ok, true, `git branch -f deveria funcionar após detach da IDE, mas falhou: ${branchFWithDetach.stderr}`);

  // Re-attach para deixar a IDE consistente.
  postMergeReattach(root, 'master');
  assert.equal(currentBranch(idePath), 'master');
});

/**
 * Testes dos hooks `pre-merge-ide.mjs` e `post-merge-ide.mjs` (#308).
 *
 * Fluxos cobertos:
 *   1. pre-merge: detach da worktree IDE quando em master com árvore limpa
 *   2. pre-merge: no-op quando o marker não existe
 *   3. pre-merge: skip quando a IDE está com árvore suja
 *   4. pre-merge: skip quando a IDE já está detached
 *   5. post-merge: re-attach da IDE na branch de integração
 *   6. post-merge: no-op quando o marker não existe
 *   7. post-merge: atualiza o marker após o checkout
 *   8. Ciclo completo: pre-merge detach → post-merge re-attach
 *
 * Usa repositórios git TEMPORÁRIOS reais (offline, sem rede).
 *
 * Rodar: `cd packages/cli && node --test test/hooks-ide.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { git } from '../src/lib/git.mjs';
import {
  run as preMergeRun,
  readIdeMarker,
  isTreeClean,
  currentBranch,
  detachHead,
} from '../hooks/pre-merge-ide.mjs';
import {
  run as postMergeRun,
  writeIdeMarker,
  checkoutBranch,
} from '../hooks/post-merge-ide.mjs';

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

// ─── pre-merge-ide ──────────────────────────────────────────────────────────

test('pre-merge-ide: detach quando IDE em master e árvore limpa', () => {
  const { root, idePath } = repoWithIdeWorktree('pre-merge-ok-');

  // Antes: IDE está em master.
  assert.equal(currentBranch(idePath), 'master');

  const result = preMergeRun(root);
  assert.equal(result.ok, true);
  assert.equal(result.action, 'detached');

  // Depois: IDE está detached.
  assert.equal(currentBranch(idePath), null);
});

test('pre-merge-ide: no-op quando marker não existe', () => {
  const root = tmpDir('pre-merge-no-marker-');
  initRepo(root);
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'x', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });

  const result = preMergeRun(root);
  assert.equal(result.ok, true);
  assert.equal(result.action, 'none');
});

test('pre-merge-ide: skip quando IDE tem árvore suja', () => {
  const { root, idePath } = repoWithIdeWorktree('pre-merge-dirty-');

  // Suja a worktree IDE.
  fsSync.writeFileSync(nodePath.join(idePath, 'dirty.txt'), 'sujeira', 'utf8');
  assert.equal(isTreeClean(idePath), false);

  const result = preMergeRun(root);
  assert.equal(result.ok, true);
  assert.equal(result.action, 'skipped');
  assert.match(result.message, /suja/i);

  // IDE continua em master (não detachou).
  assert.equal(currentBranch(idePath), 'master');
});

test('pre-merge-ide: skip quando IDE já está detached', () => {
  const { root, idePath } = repoWithIdeWorktree('pre-merge-detached-');

  // Detacha a IDE manualmente.
  git(['checkout', '--detach', 'HEAD'], { cwd: idePath });
  assert.equal(currentBranch(idePath), null);

  const result = preMergeRun(root);
  assert.equal(result.ok, true);
  assert.equal(result.action, 'skipped');

  // Continua detached (no-op).
  assert.equal(currentBranch(idePath), null);
});

test('pre-merge-ide: no-op quando path do marker não existe no disco', () => {
  const root = tmpDir('pre-merge-no-path-');
  initRepo(root);
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'x', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });

  // Marker aponta p/ path inexistente.
  fsSync.mkdirSync(nodePath.join(root, '.prismanage'), { recursive: true });
  fsSync.writeFileSync(
    nodePath.join(root, MARKER_REL),
    JSON.stringify({ path: '/tmp/ide-inexistente-xyz', branch: 'master' }, null, 2) + '\n',
    'utf-8',
  );

  const result = preMergeRun(root);
  assert.equal(result.ok, true);
  assert.equal(result.action, 'none');
});

// ─── post-merge-ide ─────────────────────────────────────────────────────────

test('post-merge-ide: re-attach da IDE após detach', () => {
  const { root, idePath } = repoWithIdeWorktree('post-merge-reattach-');

  // Simula o pre-merge: detach da IDE.
  git(['checkout', '--detach', 'HEAD'], { cwd: idePath });
  assert.equal(currentBranch(idePath), null);

  const result = postMergeRun(root);
  assert.equal(result.ok, true);
  assert.equal(result.action, 'reattached');

  // IDE voltou p/ master.
  assert.equal(currentBranch(idePath), 'master');

  // Marker continua íntegro.
  const marker = readIdeMarker(root);
  assert.equal(marker.branch, 'master');
  assert.equal(nodePath.resolve(marker.path), nodePath.resolve(idePath));
});

test('post-merge-ide: no-op quando marker não existe', () => {
  const root = tmpDir('post-merge-no-marker-');
  initRepo(root);
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'x', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });

  const result = postMergeRun(root);
  assert.equal(result.ok, true);
  assert.equal(result.action, 'none');
});

test('post-merge-ide: atualiza marker preservando editor', () => {
  const { root, idePath } = repoWithIdeWorktree('post-merge-editor-');

  // Adiciona `editor` no marker.
  writeIdeMarker(root, { path: idePath, branch: 'master', editor: 'vscode' });

  // Detacha e re-attacha.
  git(['checkout', '--detach', 'HEAD'], { cwd: idePath });
  const result = postMergeRun(root);
  assert.equal(result.action, 'reattached');

  const marker = readIdeMarker(root);
  assert.equal(marker.editor, 'vscode');
  assert.equal(marker.branch, 'master');
});

test('post-merge-ide: skip quando checkout falha (branch inexistente)', () => {
  const { root, idePath } = repoWithIdeWorktree('post-merge-fail-');

  // Marker aponta p/ branch inexistente.
  writeIdeMarker(root, { path: idePath, branch: 'branch-inexistente-xyz' });

  const result = postMergeRun(root);
  assert.equal(result.ok, true);
  assert.equal(result.action, 'skipped');
  assert.match(result.message, /checkout falhou/);
});

// ─── Ciclo completo ─────────────────────────────────────────────────────────

test('ciclo: pre-merge detach + post-merge re-attach', () => {
  const { root, idePath } = repoWithIdeWorktree('ciclo-completo-');

  // Antes: IDE em master.
  assert.equal(currentBranch(idePath), 'master');

  const pre = preMergeRun(root);
  assert.equal(pre.action, 'detached');
  assert.equal(currentBranch(idePath), null);

  const post = postMergeRun(root);
  assert.equal(post.action, 'reattached');
  assert.equal(currentBranch(idePath), 'master');
});

// ─── Helpers exportados (cobertura de API) ──────────────────────────────────

test('helpers: readIdeMarker retorna null p/ arquivo inválido', () => {
  const root = tmpDir('helper-bad-marker-');
  fsSync.mkdirSync(nodePath.join(root, '.prismanage'), { recursive: true });
  fsSync.writeFileSync(nodePath.join(root, MARKER_REL), 'json-invalido{', 'utf-8');
  assert.equal(readIdeMarker(root), null);
});

test('helpers: writeIdeMarker cria o marker atômico', () => {
  const root = tmpDir('helper-write-marker-');
  const idePath = nodePath.join(root, 'fake-ide');
  writeIdeMarker(root, { path: idePath, branch: 'master' });
  const marker = readIdeMarker(root);
  assert.equal(marker.branch, 'master');
  assert.equal(marker.path, idePath);
});

test('helpers: detachHead em worktree detached é no-op (ok:true)', () => {
  const { idePath } = repoWithIdeWorktree('helper-detach-');
  git(['checkout', '--detach', 'HEAD'], { cwd: idePath });
  const d = detachHead(idePath);
  assert.equal(d.ok, true);
});

test('helpers: checkoutBranch retorna ok:false p/ branch inexistente', () => {
  const { idePath } = repoWithIdeWorktree('helper-checkout-');
  const r = checkoutBranch(idePath, 'branch-inexistente-xyz');
  assert.equal(r.ok, false);
  assert.ok(r.stderr);
});

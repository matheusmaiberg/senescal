/**
 * Testes do comando `agent sync ide` (#300) — cria/atualiza worktrees/ide em
 * master para o VS Code abrir sem "detached HEAD" no dir principal (modelo
 * master-fixo).
 *
 * Fluxos cobertos:
 *   1. Criação da worktree IDE do zero (worktrees/ide não existe)
 *   2. Idempotência (re-rodar não quebra nada)
 *   3. Refresh (worktree já existe em master mas está atrás)
 *   4. Reposicionamento (worktree em outra branch → volta para master)
 *   5. Flag --dry-run (preview sem efeitos)
 *   6. Marker .prismanage/ide-worktree.json (escrita, leitura, recusa de árvore suja)
 *   7. Flag --ide no `agent sync detach` (detach da worktree IDE)
 *
 * Usa repositórios git TEMPORÁRIOS reais (offline, sem rede).
 *
 * Rodar: `node --test`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import ideCmd, { IDE_NAME, ideMarkerPath, ideWorktreePath, clearIdeMarker } from '../src/agent/sync/ide.mjs';
import detachCmd from '../src/agent/sync/detach.mjs';
import { git } from '../src/lib/git.mjs';

const SCRIPTS_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

function initRepo(dir) {
  git(['init', '-q', '-b', 'master'], { cwd: dir });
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
    // ProcessPort no-op: evita que o auto-open tente abrir editor real nos testes (#305).
    _processPort: { which() { return null; }, spawn() {} },
  };
}

/** Repo em master com 1 commit, detached no topo (modelo master-fixo). */
function repoDetachedOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  // Detacha no topo de master (como o `agent sync detach` faz).
  git(['checkout', '--detach', 'HEAD'], { cwd: root });
  return root;
}

// ─── Testes ─────────────────────────────────────────────────────────────────

test('agent-sync-ide: cria worktrees/ide do zero com marker', async () => {
  const root = repoDetachedOnMaster('ide-create-');
  const ctx = makeCtx({ root });
  const wtPath = ideWorktreePath(ctx);

  const res = await ideCmd.run(ctx);
  assert.equal(res.ok, true, `criação falhou: ${res.message}`);
  assert.equal(res.changed, true);
  assert.equal(res.branch, 'master');
  assert.ok(fsSync.existsSync(wtPath), `worktree não criada: ${wtPath}`);

  // Marker gravado.
  const markerFile = ideMarkerPath(ctx);
  assert.ok(fsSync.existsSync(markerFile), 'marker não gravado');
  const marker = JSON.parse(fsSync.readFileSync(markerFile, 'utf-8'));
  assert.equal(marker.branch, 'master');
  assert.equal(nodePath.resolve(marker.path), nodePath.resolve(wtPath));

  // Worktree está em master.
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: wtPath, allowFail: true }).stdout;
  assert.equal(branch, 'master');

  // Limpeza: remove a worktree p/ não deixar debris em /tmp.
  git(['worktree', 'remove', '--force', wtPath], { cwd: root, allowFail: true });
});

test('agent-sync-ide: idempotente (re-rodar não quebra)', async () => {
  const root = repoDetachedOnMaster('ide-idemp-');
  const ctx = makeCtx({ root });
  const wtPath = ideWorktreePath(ctx);

  const r1 = await ideCmd.run(ctx);
  assert.equal(r1.ok, true);
  assert.equal(r1.changed, true);

  const r2 = await ideCmd.run(ctx);
  assert.equal(r2.ok, true);
  assert.equal(r2.changed, false, 're-rodar deve ser no-op');
  assert.ok(/pronta/i.test(r2.message));

  git(['worktree', 'remove', '--force', wtPath], { cwd: root, allowFail: true });
});

test('agent-sync-ide: --dry-run não cria nada', async () => {
  const root = repoDetachedOnMaster('ide-dry-');
  const ctx = makeCtx({ root, flags: { 'dry-run': true } });
  const wtPath = ideWorktreePath(ctx);

  const res = await ideCmd.run(ctx);
  assert.equal(res.ok, true);
  assert.equal(res.dry_run, true);
  assert.equal(res.changed, undefined);
  assert.ok(!fsSync.existsSync(wtPath), 'dry-run não pode criar worktree');
  assert.ok(!fsSync.existsSync(ideMarkerPath(ctx)), 'dry-run não pode criar marker');
});

test('agent-sync-ide: recusa criar se master não existe localmente e fetch falha', async () => {
  // Repo em branch 'main' (master não existe).
  const root = tmpDir('ide-nomaster-');
  initRepo(root);
  // initRepo já cria em master (-b master); vamos criar 'outro' e apagar master.
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'x', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  git(['branch', '-m', 'master', 'outro'], { cwd: root });

  const ctx = makeCtx({ root });
  // O fetch vai falhar (não há remote 'origin' real), e master não existe local.
  const res = await ideCmd.run(ctx);
  assert.equal(res.ok, false);
  assert.ok(/não existe|fetch/i.test(res.message));
});

test('agent-sync-detach --ide: detacha worktree IDE', async () => {
  const root = repoDetachedOnMaster('ide-detach-');
  const ctxIde = makeCtx({ root });
  const wtPath = ideWorktreePath(ctxIde);

  // Cria a IDE primeiro.
  const r1 = await ideCmd.run(ctxIde);
  assert.equal(r1.ok, true);

  // Agora detacha só a IDE.
  const ctxDetach = makeCtx({ root, flags: { ide: true } });
  const r2 = await detachCmd.run(ctxDetach);
  assert.equal(r2.ok, true, `detach --ide falhou: ${r2.message}`);
  assert.equal(r2.changed, true);

  // Confere: worktree IDE está detached.
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: wtPath, allowFail: true }).stdout;
  assert.equal(branch, 'HEAD', `esperava detached, veio branch: ${branch}`);

  // Marker foi removido.
  assert.ok(!fsSync.existsSync(ideMarkerPath(ctxIde)), 'marker deveria ter sido removido');

  git(['worktree', 'remove', '--force', wtPath], { cwd: root, allowFail: true });
});

test('agent-sync-detach --ide: no-op se worktree IDE não existe', async () => {
  const root = repoDetachedOnMaster('ide-detach-noop-');
  const ctx = makeCtx({ root, flags: { ide: true } });
  const res = await detachCmd.run(ctx);
  assert.equal(res.ok, true);
  assert.equal(res.changed, false);
  assert.ok(/não existe/i.test(res.message));
});

test('agent-sync-detach --ide: recusa se worktree IDE tem árvore suja', async () => {
  const root = repoDetachedOnMaster('ide-detach-dirty-');
  const ctxIde = makeCtx({ root });
  const wtPath = ideWorktreePath(ctxIde);

  const r1 = await ideCmd.run(ctxIde);
  assert.equal(r1.ok, true);

  // Suja a worktree IDE.
  fsSync.writeFileSync(nodePath.join(wtPath, 'dirty.txt'), 'x', 'utf8');

  const ctxDetach = makeCtx({ root, flags: { ide: true } });
  const r2 = await detachCmd.run(ctxDetach);
  assert.equal(r2.ok, false);
  assert.ok(/mudanças|commitadas/i.test(r2.message));

  // Limpeza.
  fsSync.unlinkSync(nodePath.join(wtPath, 'dirty.txt'));
  git(['worktree', 'remove', '--force', wtPath], { cwd: root, allowFail: true });
});

test('agent-sync-ide: reposiciona worktree em outra branch para master', async () => {
  const root = repoDetachedOnMaster('ide-repos-');
  const ctx0 = makeCtx({ root });
  const wtPath = ideWorktreePath(ctx0);

  // Cria a worktree IDE em master normalmente.
  const r1 = await ideCmd.run(ctx0);
  assert.equal(r1.ok, true);

  // Muda a worktree IDE para outra branch (cria 'tmp', faz checkout lá).
  git(['checkout', '-q', '-b', 'tmp'], { cwd: wtPath });
  const branchTmp = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: wtPath, allowFail: true }).stdout;
  assert.equal(branchTmp, 'tmp');

  // Re-rodar agent sync ide deve reposicionar em master.
  const r2 = await ideCmd.run(ctx0);
  assert.equal(r2.ok, true, `reposicionamento falhou: ${r2.message}`);
  assert.equal(r2.changed, true);
  assert.equal(r2.branch, 'master');

  const branchFinal = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: wtPath, allowFail: true }).stdout;
  assert.equal(branchFinal, 'master');

  git(['worktree', 'remove', '--force', wtPath], { cwd: root, allowFail: true });
});

test('agent-sync-ide: refresh — worktree em master absorve commits novos de origin/master', async () => {
  // Cenário: worktree IDE já existe em master, mas origin/master avançou (outro
  // agente mergeou PR). O sync ide deve detectar o behind e fazer fast-forward.
  const bareDir = tmpDir('ide-refresh-bare-');
  const root = tmpDir('ide-refresh-');

  // "remoto" bare.
  git(['init', '-q', '--bare'], { cwd: bareDir });

  // Repo local com 1 commit + origin apontando pro bare.
  initRepo(root);
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  git(['remote', 'add', 'origin', bareDir], { cwd: root });
  git(['push', '-q', '-u', 'origin', 'master'], { cwd: root });

  // Detacha o dir principal (modelo master-fixo).
  git(['checkout', '--detach', 'HEAD'], { cwd: root });

  const ctx = makeCtx({ root });
  const wtPath = ideWorktreePath(ctx);

  // 1) Cria a worktree IDE em master.
  const r1 = await ideCmd.run(ctx);
  assert.equal(r1.ok, true, `criação falhou: ${r1.message}`);
  const shaBefore = git(['rev-parse', 'HEAD'], { cwd: wtPath }).stdout;

  // 2) Simula outro agente avançando origin/master (clone → commit → push).
  const otherClone = tmpDir('ide-refresh-other-');
  git(['clone', '-q', bareDir, otherClone], {});
  git(['config', 'user.email', 'test@example.com'], { cwd: otherClone });
  git(['config', 'user.name', 'Test'], { cwd: otherClone });
  git(['config', 'commit.gpgsign', 'false'], { cwd: otherClone });
  fsSync.writeFileSync(nodePath.join(otherClone, 'b.txt'), 'new stuff', 'utf8');
  git(['add', 'b.txt'], { cwd: otherClone });
  git(['commit', '-q', '-m', 'ahead commit'], { cwd: otherClone });
  git(['push', '-q', 'origin', 'master'], { cwd: otherClone });
  fsSync.rmSync(otherClone, { recursive: true, force: true });

  // 3) Re-rodar agent sync ide deve detectar behind e fazer fast-forward.
  const r2 = await ideCmd.run(ctx);
  assert.equal(r2.ok, true, `refresh falhou: ${r2.message}`);
  const shaAfter = git(['rev-parse', 'HEAD'], { cwd: wtPath }).stdout;
  assert.notEqual(shaAfter, shaBefore, 'worktree IDE deveria ter avançado (fast-forward)');

  // 4) Confere que o arquivo novo chegou.
  assert.ok(fsSync.existsSync(nodePath.join(wtPath, 'b.txt')), 'arquivo do commit novo ausente na worktree IDE');

  // Limpeza.
  git(['worktree', 'remove', '--force', wtPath], { cwd: root, allowFail: true });
});

test('clearIdeMarker: best-effort (não lança se marker não existe)', () => {
  const root = repoDetachedOnMaster('ide-clear-');
  const ctx = makeCtx({ root });
  assert.doesNotThrow(() => clearIdeMarker(ctx));
  // Re-rodar também não lança.
  assert.doesNotThrow(() => clearIdeMarker(ctx));
});

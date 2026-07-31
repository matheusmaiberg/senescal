/**
 * Testes do módulo `agent/sync/ide-health.mjs` (#306) — L4 Health Check da
 * worktree IDE com desacoplamento ports & adapters.
 *
 * Fluxos cobertos:
 *   1. checkHealth — tudo OK quando worktree saudável
 *   2. checkHealth — detecta marker-exists (marker ausente)
 *   3. checkHealth — detecta worktree-exists (worktree não registrada)
 *   4. checkHealth — detecta branch-correct (em outra branch)
 *   5. checkHealth — detecta up-to-date (atrás de origin/master)
 *   6. checkHealth — detecta tree-clean (árvore suja, NOT fixable)
 *   7. checkHealth — detecta git-dir-valid (.git corrompido)
 *   8. autoHeal — corrige marker-exists (re-cria marker)
 *   9. autoHeal — corrige worktree-exists (re-cria worktree)
 *  10. autoHeal — recusa heal com árvore suja (tree-clean)
 *  11. autoHeal — corrige branch-correct (checkout da branch correta)
 *  12. autoHeal — corrige up-to-date (fast-forward)
 *  13. autoHeal — corrige git-dir-valid (re-cria worktree + marker)
 *
 * Usa repos git TEMPORÁRIOS reais (offline, sem rede) + ports mockáveis.
 *
 * Rodar: `cd packages/cli && node --test test/agent-sync-ide-health.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { checkHealth, autoHeal } from '../src/agent/sync/ide-health.mjs';
import { defaultGitPort, defaultFsPort } from '../src/agent/sync/ide-ports.mjs';
import { ideMarkerPath, ideWorktreePath, clearIdeMarker } from '../src/agent/sync/ide.mjs';
import { git } from '../src/lib/git.mjs';

// ─── Helpers ──────────────────────────────────────────────────────────────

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

/**
 * Cria ctx mínimo para os testes (aponta para um repo real temporário).
 * Config vazia → defaults (integrationBranch: 'master').
 */
function makeCtx(root) {
  return {
    log: noopLog,
    paths: { root },
    config: {},
    args: { positional: [], flags: {}, dryRun: false },
  };
}

/**
 * Repo temporário em master com 1 commit, detached no topo (modelo master-fixo).
 * Retorna { root, ctx }.
 */
function repoDetachedOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  git(['checkout', '--detach', 'HEAD'], { cwd: root });
  return { root, ctx: makeCtx(root) };
}

/** Cria worktree IDE real no repo (via git worktree add). */
function createRealWorktree(ctx) {
  const wtPath = ideWorktreePath(ctx);
  git(['worktree', 'add', wtPath, 'master'], { cwd: ctx.paths.root });
  return wtPath;
}

/** Escreve marker IDE válido manualmente. */
function writeValidMarker(ctx, wtPath, branch = 'master') {
  const mPath = ideMarkerPath(ctx);
  fsSync.mkdirSync(nodePath.dirname(mPath), { recursive: true });
  fsSync.writeFileSync(mPath, JSON.stringify({ path: wtPath, branch }, null, 2) + '\n', 'utf8');
}

/** Mock de FsPort vazio (todos os métodos são no-ops). */
function emptyFsPort() {
  return {
    readFile() { throw new Error('not found'); },
    writeFile() {},
    exists() { return false; },
    unlink() {},
    mkdir() {},
    rm() {},
  };
}

// ─── checkHealth ──────────────────────────────────────────────────────────

test('checkHealth: tudo OK quando worktree saudável', () => {
  const { ctx } = repoDetachedOnMaster('health-ok-');
  const wtPath = createRealWorktree(ctx);
  writeValidMarker(ctx, wtPath);

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);

  assert.equal(report.ok, true, `report.ok deveria ser true, issues: ${JSON.stringify(report.issues)}`);
  assert.equal(report.issues.length, 0);
});

test('checkHealth: detecta marker-exists (marker ausente)', () => {
  const { ctx } = repoDetachedOnMaster('health-marker-');
  createRealWorktree(ctx);
  // Não escreve o marker → deve detectar ausência.

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);

  assert.equal(report.ok, false);
  const markerIssue = report.issues.find((i) => i.code === 'marker-exists');
  assert.ok(markerIssue, 'deveria detectar marker-exists');
  assert.equal(markerIssue.fixable, true);
});

test('checkHealth: detecta worktree-exists (worktree não registrada)', () => {
  const { ctx } = repoDetachedOnMaster('health-wt-');
  // Não cria worktree nem marker.

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);

  assert.equal(report.ok, false);
  const wtIssue = report.issues.find((i) => i.code === 'worktree-exists');
  assert.ok(wtIssue, 'deveria detectar worktree-exists');
  assert.equal(wtIssue.fixable, true);
  // Sem worktree, branch/up-to-date/tree-clean não devem aparecer.
  const codes = report.issues.map((i) => i.code);
  assert.ok(!codes.includes('branch-correct'));
  assert.ok(!codes.includes('up-to-date'));
  assert.ok(!codes.includes('tree-clean'));
});

test('checkHealth: detecta branch-correct (em outra branch)', () => {
  const { ctx, root } = repoDetachedOnMaster('health-branch-');
  const wtPath = createRealWorktree(ctx);
  writeValidMarker(ctx, wtPath);

  // Cria uma branch "other" e faz checkout na worktree.
  git(['branch', 'other'], { cwd: root });
  git(['checkout', 'other'], { cwd: wtPath });

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);

  assert.equal(report.ok, false);
  const branchIssue = report.issues.find((i) => i.code === 'branch-correct');
  assert.ok(branchIssue, 'deveria detectar branch-correct');
  assert.equal(branchIssue.fixable, true);
  assert.match(branchIssue.message, /other/);
});

test('checkHealth: detecta up-to-date (atrás de origin/master)', () => {
  const { ctx, root } = repoDetachedOnMaster('health-behind-');

  // Configura "origin" como um bare repo local para simular remote.
  const originDir = tmpDir('origin-');
  git(['init', '-q', '--bare', '-b', 'master'], { cwd: originDir });
  git(['remote', 'add', 'origin', originDir], { cwd: root });
  git(['push', '-q', 'origin', 'master'], { cwd: root });

  const wtPath = createRealWorktree(ctx);
  writeValidMarker(ctx, wtPath);

  // Faz um commit na worktree (que tem master checked out) e push.
  // Isso avança origin/master, deixando a worktree atrás após o fetch.
  fsSync.writeFileSync(nodePath.join(wtPath, 'b.txt'), 'new', 'utf8');
  git(['add', 'b.txt'], { cwd: wtPath });
  git(['commit', '-q', '-m', 'second'], { cwd: wtPath });
  git(['push', '-q', 'origin', 'master'], { cwd: wtPath });
  // Reset local master para o commit anterior (simula estar atrás).
  git(['reset', '--hard', 'HEAD~1'], { cwd: wtPath });

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);

  const behindIssue = report.issues.find((i) => i.code === 'up-to-date');
  assert.ok(behindIssue, `deveria detectar up-to-date, issues: ${JSON.stringify(report.issues)}`);
  assert.equal(behindIssue.fixable, true);
  assert.match(behindIssue.message, /1 commit/);
});

test('checkHealth: detecta tree-clean (árvore suja, NOT fixable)', () => {
  const { ctx } = repoDetachedOnMaster('health-dirty-');
  const wtPath = createRealWorktree(ctx);
  writeValidMarker(ctx, wtPath);

  // Cria arquivo não rastreado na worktree.
  fsSync.writeFileSync(nodePath.join(wtPath, 'dirty.txt'), 'oops', 'utf8');

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);

  assert.equal(report.ok, false);
  const dirtyIssue = report.issues.find((i) => i.code === 'tree-clean');
  assert.ok(dirtyIssue, 'deveria detectar tree-clean');
  assert.equal(dirtyIssue.fixable, false);
});

test('checkHealth: detecta git-dir-valid (.git corrompido)', () => {
  const { ctx } = repoDetachedOnMaster('health-gitdir-');
  const wtPath = createRealWorktree(ctx);
  writeValidMarker(ctx, wtPath);

  // Mock GitPort: simula .git corrompido (rev-parse --git-dir falha).
  const realPort = defaultGitPort();
  const corruptGitPort = {
    exec(args, opts) {
      if (args[0] === 'rev-parse' && args[1] === '--git-dir') {
        return { ok: false, stdout: '', stderr: 'corrupted' };
      }
      return realPort.exec(args, opts);
    },
  };

  const deps = { gitPort: corruptGitPort, fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);

  assert.equal(report.ok, false);
  const gitDirIssue = report.issues.find((i) => i.code === 'git-dir-valid');
  assert.ok(gitDirIssue, `deveria detectar git-dir-valid, issues: ${JSON.stringify(report.issues)}`);
  assert.equal(gitDirIssue.fixable, true);
});

// ─── autoHeal ─────────────────────────────────────────────────────────────

test('autoHeal: corrige marker-exists (re-cria marker)', () => {
  const { ctx } = repoDetachedOnMaster('heal-marker-');
  const wtPath = createRealWorktree(ctx);
  // Marker ausente.

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);
  assert.ok(report.issues.some((i) => i.code === 'marker-exists'));

  const healResult = autoHeal(deps, ctx, report.issues);
  assert.equal(healResult.ok, true, `heal falhou: ${healResult.message}`);
  assert.ok(healResult.healed.includes('marker-exists'));

  // Verifica que o marker foi re-criado.
  const mPath = ideMarkerPath(ctx);
  assert.ok(fsSync.existsSync(mPath), 'marker deveria existir após heal');
  const parsed = JSON.parse(fsSync.readFileSync(mPath, 'utf8'));
  assert.equal(parsed.branch, 'master');
});

test('autoHeal: corrige worktree-exists (re-cria worktree)', () => {
  const { ctx } = repoDetachedOnMaster('heal-wt-');
  // Não cria worktree.

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);
  assert.ok(report.issues.some((i) => i.code === 'worktree-exists'));

  const healResult = autoHeal(deps, ctx, report.issues);
  assert.equal(healResult.ok, true, `heal falhou: ${healResult.message}`);
  assert.ok(healResult.healed.includes('worktree-exists'));

  // Verifica que a worktree foi re-criada.
  const wtPath = ideWorktreePath(ctx);
  assert.ok(fsSync.existsSync(wtPath), 'worktree deveria existir após heal');
  // E o marker também.
  const mPath = ideMarkerPath(ctx);
  assert.ok(fsSync.existsSync(mPath), 'marker deveria existir após heal');
});

test('autoHeal: recusa heal com árvore suja (tree-clean)', () => {
  const { ctx } = repoDetachedOnMaster('heal-dirty-');
  const wtPath = createRealWorktree(ctx);
  writeValidMarker(ctx, wtPath);

  // Cria arquivo não rastreado (árvore suja).
  fsSync.writeFileSync(nodePath.join(wtPath, 'dirty.txt'), 'oops', 'utf8');

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);
  assert.ok(report.issues.some((i) => i.code === 'tree-clean'));

  const healResult = autoHeal(deps, ctx, report.issues);
  assert.equal(healResult.ok, false);
  assert.equal(healResult.healed.length, 0);
  assert.match(healResult.message, /Recusado/);
});

test('autoHeal: corrige branch-correct (checkout da branch correta)', () => {
  const { ctx, root } = repoDetachedOnMaster('heal-branch-');
  const wtPath = createRealWorktree(ctx);
  writeValidMarker(ctx, wtPath);

  // Muda para outra branch.
  git(['branch', 'other'], { cwd: root });
  git(['checkout', 'other'], { cwd: wtPath });

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);
  assert.ok(report.issues.some((i) => i.code === 'branch-correct'));

  const healResult = autoHeal(deps, ctx, report.issues);
  assert.equal(healResult.ok, true, `heal falhou: ${healResult.message}`);
  assert.ok(healResult.healed.includes('branch-correct'));

  // Verifica que está em master de novo.
  const res = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: wtPath });
  assert.equal(res.stdout, 'master');
});

test('autoHeal: corrige up-to-date (fast-forward)', () => {
  const { ctx, root } = repoDetachedOnMaster('heal-behind-');

  // Configura "origin" como bare repo local.
  const originDir = tmpDir('origin-');
  git(['init', '-q', '--bare', '-b', 'master'], { cwd: originDir });
  git(['remote', 'add', 'origin', originDir], { cwd: root });
  git(['push', '-q', 'origin', 'master'], { cwd: root });

  const wtPath = createRealWorktree(ctx);
  writeValidMarker(ctx, wtPath);

  // Avança origin via worktree (que tem master checked out) + reset.
  fsSync.writeFileSync(nodePath.join(wtPath, 'c.txt'), 'new', 'utf8');
  git(['add', 'c.txt'], { cwd: wtPath });
  git(['commit', '-q', '-m', 'second'], { cwd: wtPath });
  git(['push', '-q', 'origin', 'master'], { cwd: wtPath });
  git(['reset', '--hard', 'HEAD~1'], { cwd: wtPath });

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);
  assert.ok(report.issues.some((i) => i.code === 'up-to-date'));

  const healResult = autoHeal(deps, ctx, report.issues);
  assert.equal(healResult.ok, true, `heal falhou: ${healResult.message}`);
  assert.ok(healResult.healed.includes('up-to-date'));

  // Verifica que a worktree não está mais atrás.
  const report2 = checkHealth(deps, ctx);
  const behindIssue = report2.issues.find((i) => i.code === 'up-to-date');
  assert.equal(behindIssue, undefined, 'não deveria detectar up-to-date após heal');
});

test('autoHeal: corrige git-dir-valid (re-cria worktree + marker)', () => {
  const { ctx } = repoDetachedOnMaster('heal-gitdir-');
  const wtPath = createRealWorktree(ctx);
  writeValidMarker(ctx, wtPath);

  // Corrompe .git da worktree (remove read-only primeiro no Windows).
  const gitFile = nodePath.join(wtPath, '.git');
  try { fsSync.chmodSync(gitFile, 0o666); } catch { /* may not be needed */ }
  fsSync.unlinkSync(gitFile);
  fsSync.writeFileSync(gitFile, 'garbage', 'utf8');

  const deps = { gitPort: defaultGitPort(), fsPort: defaultFsPort() };
  const report = checkHealth(deps, ctx);
  assert.ok(report.issues.some((i) => i.code === 'git-dir-valid'));

  const healResult = autoHeal(deps, ctx, report.issues);
  assert.equal(healResult.ok, true, `heal falhou: ${healResult.message}`);
  assert.ok(healResult.healed.includes('git-dir-valid'));

  // Verifica que a worktree está íntegra de novo (usa gitPort real p/ check).
  const report2 = checkHealth(deps, ctx);
  const gitDirIssue = report2.issues.find((i) => i.code === 'git-dir-valid');
  assert.equal(gitDirIssue, undefined, 'não deveria detectar git-dir-valid após heal');
});

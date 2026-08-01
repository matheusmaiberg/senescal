/**
 * provision-from-linked-worktree.test.mjs — Regressão do fix #365
 *
 * BUG: `agent sync start` rodado de dentro de uma worktree vinculada
 * (ex.: worktrees/ide — comum no VS Code) criava worktrees ANINHADAS
 * (worktrees/ide/worktrees/<nome>) porque provision.mjs usava paths.root
 * (que desde PR #338 significa "worktree atual", não "repo raiz").
 *
 * FIX: provision.mjs agora ancora em mainWorktreePath(ctx) + worktreePath(ctx, name),
 * funções canônicas de D-02 que resolvem a raiz principal independente do cwd.
 *
 * Este teste garante que o comportamento não regreda.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

import { provisionWorktree } from '../src/agent/lib/provision.mjs';
import { git } from '../src/lib/git.mjs';

// ─── fixtures ─────────────────────────────────────────────────────────────────

let tempRepoRoot = null;

function createTempRepo() {
  const tempDir = join(tmpdir(), `prov-linked-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(tempDir, { recursive: true });

  const r = spawnSync('git', ['init', '-q', '-b', 'master'], { cwd: tempDir });
  if (r.status !== 0) {
    // fallback para git < 2.28 (sem -b)
    spawnSync('git', ['init', '-q'], { cwd: tempDir });
    spawnSync('git', ['checkout', '-q', '-b', 'master'], { cwd: tempDir });
  }
  spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tempDir });
  spawnSync('git', ['config', 'user.name', 'Test User'], { cwd: tempDir });

  writeFileSync(join(tempDir, 'README.md'), '# Test Repo', 'utf-8');
  spawnSync('git', ['add', 'README.md'], { cwd: tempDir });
  spawnSync('git', ['commit', '-q', '-m', 'Initial commit'], { cwd: tempDir });

  return tempDir;
}

function makeCtx(root) {
  return {
    paths: { root },
    config: {
      agents: {
        worktreesDir: 'worktrees',
        integrationBranch: 'master',
        branchPrefix: 'agent/',
      },
      git: { autoSync: false, remote: 'origin' },
    },
    log: {
      info: () => {},
      warn: () => {},
      error: () => {},
    },
  };
}

// ─── testes ───────────────────────────────────────────────────────────────────

describe('provisionWorktree — regressão #365 (re-âncora na raiz)', () => {
  before(() => {
    tempRepoRoot = createTempRepo();
  });

  after(() => {
    if (tempRepoRoot && existsSync(tempRepoRoot)) {
      // git worktree prune + rm é mais seguro que rm -rf em worktree (Windows/EPERM)
      spawnSync('git', ['worktree', 'prune', '--expire', 'now'], { cwd: tempRepoRoot });
      rmSync(tempRepoRoot, { recursive: true, force: true });
    }
  });

  it('provision a partir de worktree vinculada cria na raiz (não aninhada)', async () => {
    // 1) Cria worktree "IDE" vinculada à main (simula worktrees/ide do VS Code)
    const idePath = join(tempRepoRoot, 'worktrees', 'ide');
    mkdirSync(idePath, { recursive: true });
    const addRes = git(['worktree', 'add', '-q', '-b', 'agent/ide-stale', idePath, 'master'], {
      cwd: tempRepoRoot,
      allowFail: true,
    });
    assert.ok(addRes.ok, `git worktree add da IDE deve passar: ${addRes.stderr || addRes.stdout}`);

    // 2) Provisiona a partir da worktree IDE (paths.root = idePath ≠ main).
    // Antes do fix, a nova worktree nascia em worktrees/ide/worktrees/<nome> (aninhada).
    // Depois do fix, nasce em worktrees/<nome> (raiz principal).
    const ideCtx = makeCtx(idePath);
    const nestedName = `nested-${Date.now()}`;
    const nestedBranch = `agent/${nestedName}`;

    const result = await provisionWorktree(ideCtx, {
      name: nestedName,
      branch: nestedBranch,
      base: 'master',
      task: 'regression #365',
      noSync: true,
      noEnv: true,
      noNodeModules: true,
      install: false,
    });

    assert.equal(result.ok, true, `provision deve ter sucesso: ${result.message || ''}`);

    const expected = resolve(join(tempRepoRoot, 'worktrees', nestedName));
    const actual = resolve(result.path);
    assert.equal(
      actual,
      expected,
      `worktree deve estar na raiz (esperado=${expected}; recebido=${actual}). ` +
      `Se está em worktrees/ide/worktrees/<nome>, o bug #365 regrediu.`
    );

    // 3) Cleanup: remove a worktree criada + a IDE
    git(['worktree', 'remove', '--force', actual], { cwd: tempRepoRoot, allowFail: true });
    git(['branch', '-D', nestedBranch], { cwd: tempRepoRoot, allowFail: true });
    git(['worktree', 'remove', '--force', idePath], { cwd: tempRepoRoot, allowFail: true });
    git(['branch', '-D', 'agent/ide-stale'], { cwd: tempRepoRoot, allowFail: true });
  });

  it('provision a partir da main continua funcionando (não-regressão)', async () => {
    // Caminho canônico (sempre funcionou). Garante que o fix não quebrou o caso happy.
    const mainCtx = makeCtx(tempRepoRoot);
    const name = `mainpath-${Date.now()}`;
    const branch = `agent/${name}`;

    const result = await provisionWorktree(mainCtx, {
      name,
      branch,
      base: 'master',
      task: 'non-regression',
      noSync: true,
      noEnv: true,
      noNodeModules: true,
      install: false,
    });

    assert.equal(result.ok, true, `provision da main deve ter sucesso: ${result.message || ''}`);

    const expected = resolve(join(tempRepoRoot, 'worktrees', name));
    const actual = resolve(result.path);
    assert.equal(actual, expected, `worktree da main deve estar em ${expected}; veio ${actual}`);

    // Cleanup
    git(['worktree', 'remove', '--force', actual], { cwd: tempRepoRoot, allowFail: true });
    git(['branch', '-D', branch], { cwd: tempRepoRoot, allowFail: true });
  });
});

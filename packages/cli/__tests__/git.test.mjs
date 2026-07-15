import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { git, isDirty, findRepoRoot, isWorktree, listWorktrees } from '../src/lib/git.mjs';

describe('git wrapper', () => {
  it('retorna objeto padronizado em comando valido', () => {
    const res = git(['version']);
    assert.equal(res.ok, true);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /^git version/);
    assert.equal(typeof res.stderr, 'string');
  });

  it('allowFail nao lanca em comando invalido', () => {
    const res = git(['not-a-real-command'], { allowFail: true });
    assert.equal(res.ok, false);
    assert.notEqual(res.status, 0);
  });

  it('lanca em comando invalido sem allowFail', () => {
    assert.throws(() => git(['not-a-real-command']), /falhou/);
  });

  it('isDirty retorna contagens consistentes', () => {
    const cwd = findRepoRoot();
    assert.ok(cwd);
    const d = isDirty(cwd);
    assert.equal(typeof d.dirty, 'boolean');
    assert.equal(typeof d.staged, 'number');
    assert.equal(typeof d.modified, 'number');
    assert.equal(typeof d.untracked, 'number');
    assert.ok(d.count >= 0);
    assert.ok(d.staged + d.modified + d.untracked >= d.count || d.count === 0);
  });

  it('isWorktree retorna false na worktree principal e true em worktree secundaria', () => {
    const cwd = findRepoRoot();
    assert.ok(cwd);
    const wts = listWorktrees(cwd);
    if (wts.length <= 1) {
      // Repo sem worktrees secundarias: so podemos afirmar que a principal e false.
      assert.equal(isWorktree(cwd), false);
    } else {
      // A worktree principal (primeira) nunca e worktree secundaria.
      assert.equal(isWorktree(wts[0].path), false);
      // Qualquer outra entrada e worktree secundaria.
      assert.equal(isWorktree(wts[1].path), true);
    }
  });
});

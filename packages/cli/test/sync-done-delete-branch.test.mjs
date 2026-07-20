/**
 * test/sync-done-delete-branch.test.mjs — planBranchDeletion + buildDeleteRefArgs
 * BUG: `sync done` reportava delete-branch mesmo com a branch head em worktree
 * (Windows) — delete local recusado, remoto órfão. FIX: decide sem mentir.
 * Puro — sem rede. Rodar: cd packages/cli && node --test test/sync-done-delete-branch.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planBranchDeletion, buildDeleteRefArgs } from '../src/github/sync/done.mjs';

test('planBranchDeletion: branch livre → usa --delete-branch (legado)', () => {
  assert.deepEqual(planBranchDeletion({ headBranchCheckedOut: false }),
    { useGhDeleteFlag: true, deleteRemoteViaRest: false, keepLocal: false, childCount: 0 });
});

test('planBranchDeletion: em worktree, sem filhos → merge sem flag, deleta remoto via REST, guarda local', () => {
  assert.deepEqual(planBranchDeletion({ headBranchCheckedOut: true, openChildPRs: [] }),
    { useGhDeleteFlag: false, deleteRemoteViaRest: true, keepLocal: true, childCount: 0 });
});

test('planBranchDeletion: em worktree, com filhos → preserva remoto (retargetar antes)', () => {
  const r = planBranchDeletion({ headBranchCheckedOut: true, openChildPRs: [{ number: 10 }, { number: 11 }] });
  assert.deepEqual(r, { useGhDeleteFlag: false, deleteRemoteViaRest: false, keepLocal: true, childCount: 2 });
});

test('buildDeleteRefArgs: DELETE do ref remoto', () => {
  assert.deepEqual(buildDeleteRefArgs('o', 'r', 'feat/issue-9'),
    ['api', 'repos/o/r/git/refs/heads/feat/issue-9', '-X', 'DELETE']);
});

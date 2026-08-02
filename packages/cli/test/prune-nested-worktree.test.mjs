/**
 * Testes do scan recursivo de worktrees aninhadas (bug #365).
 *
 * Cenário: um agente criou worktree dentro de outra worktree (ex.:
 * `worktrees/ide/worktrees/workflows-agent-detachment/`). O GC padrão só varre
 * 1 nível, então worktrees aninhadas ficam invisíveis. Este módulo testa a
 * detecção (`findNestedWorktrees`) e a classificação (`reconcileWorktrees`
 * com kind `orphan-nested-worktree`).
 *
 * 100% hermético: nenhum repo git real, nenhum fs real — só objetos literais.
 *
 * Rodar: `node --test`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { reconcileWorktrees, findNestedWorktrees, KIND } from '../src/agent/lib/worktrees.mjs';

// ─── fixtures ───────────────────────────────────────────────────────────────

const ROOT = '/repo';
const WT_ROOT = '/repo/worktrees';
const CLAUDE_ROOT = '/repo/.claude/worktrees';

function baseInput(overrides = {}) {
  return {
    registry: { agents: {} },
    worktrees: [{ path: ROOT, branch: 'master' }], // worktree principal
    mainPath: ROOT,
    worktreesRoot: WT_ROOT,
    claudeWorktreesRoot: CLAUDE_ROOT,
    worktreeDirs: [],
    claudeDirs: [],
    branchPrefix: 'agent/',
    integrationBranch: 'master',
    mergedBranches: [],
    ...overrides,
  };
}

function findItem(items, name) {
  return items.find((i) => i.name === name);
}

// ─── findNestedWorktrees (função pura) ──────────────────────────────────────

test('findNestedWorktrees: sem worktrees -> array vazio', () => {
  const result = findNestedWorktrees([], ROOT);
  assert.deepEqual(result, []);
});

test('findNestedWorktrees: worktrees não-aninhadas -> array vazio', () => {
  const worktrees = [
    { path: ROOT, branch: 'master' },
    { path: `${WT_ROOT}/agent-a`, branch: 'agent/a' },
    { path: `${WT_ROOT}/agent-b`, branch: 'agent/b' },
  ];
  const result = findNestedWorktrees(worktrees, ROOT);
  assert.deepEqual(result, []);
});

test('findNestedWorktrees: detecta worktree aninhada 1 nível', () => {
  const worktrees = [
    { path: ROOT, branch: 'master' },
    { path: `${WT_ROOT}/ide`, branch: 'agent/ide' },
    { path: `${WT_ROOT}/ide/worktrees/nested-wt`, branch: 'agent/nested' },
  ];
  const result = findNestedWorktrees(worktrees, ROOT);

  assert.equal(result.length, 1, 'deve detectar 1 worktree aninhada');
  assert.equal(result[0].kind, KIND.ORPHAN_NESTED_WORKTREE);
  assert.equal(result[0].path, `${WT_ROOT}/ide/worktrees/nested-wt`);
  assert.equal(result[0].parentPath, `${WT_ROOT}/ide`);
  assert.equal(result[0].depth, 2); // ide/worktrees/nested-wt = 2 segmentos após ide
});

test('findNestedWorktrees: detecta worktree aninhada até maxDepth', () => {
  const worktrees = [
    { path: ROOT, branch: 'master' },
    { path: `${WT_ROOT}/ide`, branch: 'agent/ide' },
    { path: `${WT_ROOT}/ide/worktrees/level1/worktrees/level2`, branch: 'agent/deep' },
  ];
  // Com maxDepth=5, deve detectar (profundidade 4 <= 5)
  const result = findNestedWorktrees(worktrees, ROOT, { maxDepth: 5 });

  assert.equal(result.length, 1);
  assert.equal(result[0].depth, 4); // worktrees/level1/worktrees/level2 = 4 segmentos
});

test('findNestedWorktrees: respeita maxDepth', () => {
  const worktrees = [
    { path: ROOT, branch: 'master' },
    { path: `${WT_ROOT}/ide`, branch: 'agent/ide' },
    { path: `${WT_ROOT}/ide/worktrees/level1/worktrees/level2`, branch: 'agent/deep' },
  ];
  // Com maxDepth=2, não deve detectar (profundidade 4 > 2)
  const result = findNestedWorktrees(worktrees, ROOT, { maxDepth: 2 });
  assert.deepEqual(result, []);
});

test('findNestedWorktrees: exclui a worktree principal', () => {
  const worktrees = [
    { path: ROOT, branch: 'master' },
    { path: `${WT_ROOT}/ide`, branch: 'agent/ide' },
  ];
  const result = findNestedWorktrees(worktrees, ROOT);
  assert.deepEqual(result, []);
});

// ─── reconcileWorktrees com worktrees aninhadas ─────────────────────────────

test('reconcileWorktrees: worktree aninhada -> orphan-nested-worktree (não orphan-untracked)', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/ide`, branch: 'agent/ide' },
      { path: `${WT_ROOT}/ide/worktrees/nested-wt`, branch: 'agent/nested' },
    ],
    worktreeDirs: [
      { name: 'ide', path: `${WT_ROOT}/ide`, isEmpty: false, hasGitLink: true },
      { name: 'nested-wt', path: `${WT_ROOT}/ide/worktrees/nested-wt`, isEmpty: false, hasGitLink: true },
    ],
  });

  const { items, summary } = reconcileWorktrees(input);

  // A worktree aninhada deve ser classificada como orphan-nested-worktree
  const nested = findItem(items, 'nested-wt');
  assert.ok(nested, 'worktree aninhada deve aparecer nos itens');
  assert.equal(nested.kind, KIND.ORPHAN_NESTED_WORKTREE);
  assert.match(nested.reason, /aninhada|bug #365/i);

  // A worktree pai (ide) deve ser classificada normalmente (orphan-untracked ou active)
  const parent = findItem(items, 'ide');
  assert.ok(parent, 'worktree pai deve aparecer');
  assert.notEqual(parent.kind, KIND.ORPHAN_NESTED_WORKTREE);

  // Summary deve incluir orphan-nested-worktree
  assert.equal(summary[KIND.ORPHAN_NESTED_WORKTREE], 1);
});

test('reconcileWorktrees: worktree aninhada não é duplicada (não aparece como orphan-untracked também)', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/ide`, branch: 'agent/ide' },
      { path: `${WT_ROOT}/ide/worktrees/nested-wt`, branch: 'agent/nested' },
    ],
  });

  const { items } = reconcileWorktrees(input);

  // Conta quantos itens têm o path da worktree aninhada
  const nestedCount = items.filter((i) => i.path === `${WT_ROOT}/ide/worktrees/nested-wt`).length;
  assert.equal(nestedCount, 1, 'worktree aninhada não deve aparecer mais de uma vez');
});

test('reconcileWorktrees: múltiplas worktrees aninhadas -> todas classificadas', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${WT_ROOT}/ide`, branch: 'agent/ide' },
      { path: `${WT_ROOT}/ide/worktrees/nested-1`, branch: 'agent/n1' },
      { path: `${WT_ROOT}/ide/worktrees/nested-2`, branch: 'agent/n2' },
      { path: `${WT_ROOT}/other`, branch: 'agent/other' },
      { path: `${WT_ROOT}/other/worktrees/nested-3`, branch: 'agent/n3' },
    ],
  });

  const { items, summary } = reconcileWorktrees(input);

  const nested = items.filter((i) => i.kind === KIND.ORPHAN_NESTED_WORKTREE);
  assert.equal(nested.length, 3, 'deve detectar 3 worktrees aninhadas');
  assert.equal(summary[KIND.ORPHAN_NESTED_WORKTREE], 3);

  // Worktrees não-aninhadas não devem ser classificadas como nested
  const otherItem = findItem(items, 'other');
  assert.ok(otherItem);
  assert.notEqual(otherItem.kind, KIND.ORPHAN_NESTED_WORKTREE);
});

test('reconcileWorktrees: worktree aninhada em .claude/worktrees/ também detectada', () => {
  const input = baseInput({
    worktrees: [
      { path: ROOT, branch: 'master' },
      { path: `${CLAUDE_ROOT}/review-session`, branch: 'worktree/review' },
      { path: `${CLAUDE_ROOT}/review-session/worktrees/nested-review`, branch: 'agent/nested' },
    ],
  });

  const { items } = reconcileWorktrees(input);

  const nested = items.find((i) => i.kind === KIND.ORPHAN_NESTED_WORKTREE);
  assert.ok(nested, 'worktree aninhada em .claude/worktrees/ deve ser detectada');
  assert.equal(nested.path, `${CLAUDE_ROOT}/review-session/worktrees/nested-review`);
});

// ─── integração com prune (kind está em KIND) ───────────────────────────────

test('KIND.ORPHAN_NESTED_WORKTREE existe e tem valor correto', () => {
  assert.equal(KIND.ORPHAN_NESTED_WORKTREE, 'orphan-nested-worktree');
});

test('findNestedWorktrees é exportada e é função', () => {
  assert.equal(typeof findNestedWorktrees, 'function');
});

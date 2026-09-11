/**
 * test/master-write-guard.test.mjs — .claude/hooks/rules/master-write-guard.mjs
 *
 * Cobre o objetivo "isolamento de worktree por padrão": Write/Edit no dir
 * PRINCIPAL deve ser bloqueado SEMPRE (não só em master/main/detached) — o
 * gap era um checkout pra uma branch EXISTENTE (sem '-b') no dir principal,
 * que não passa pelo gate protected-branch (que só intercepta verbos git de
 * "início de trabalho": commit, checkout -b, switch -c) e antes também
 * escapava deste gate porque a branch não estava em DEFAULT_BRANCHES.
 *
 * Também serve de regressão pra flaw edit-hook-ignores-worktree-target: a
 * resolução do alvo é 100% por PATH (findContainingWorktree comparando o
 * file_path contra `git worktree list --porcelain`), nunca por cwd do
 * processo host — então editar um arquivo de uma worktree ISOLADA continua
 * permitido mesmo com o processo do hook rodando com cwd no dir principal.
 *
 * Integração usa repos git reais em tmp dir (sem rede) + process.chdir,
 * porque listWorktrees() lê o cwd do processo (é assim que os hooks rodam
 * de verdade — cwd da sessão = raiz do repo/worktree).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { git } from '../src/lib/git.mjs';
import {
  extractTargetPath, isExempted, findContainingWorktree, execute,
} from '../../../.claude/hooks/rules/master-write-guard.mjs';

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

function initRepo(dir) {
  git(['init', '-q', '-b', 'master'], { cwd: dir });
  git(['config', 'user.email', 'test@example.com'], { cwd: dir });
  git(['config', 'user.name', 'Test'], { cwd: dir });
  git(['config', 'commit.gpgsign', 'false'], { cwd: dir });
  fsSync.writeFileSync(nodePath.join(dir, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: dir });
  git(['commit', '-q', '-m', 'init'], { cwd: dir });
}

function writeInput(filePath) {
  return { tool_name: 'Write', tool_input: { file_path: filePath } };
}

// ─── funções puras ────────────────────────────────────────────────────────────

test('extractTargetPath: só ferramentas de escrita têm campo mapeado', () => {
  assert.equal(extractTargetPath({ tool_name: 'Write', tool_input: { file_path: 'x.txt' } }), 'x.txt');
  assert.equal(extractTargetPath({ tool_name: 'Edit', tool_input: { file_path: 'y.txt' } }), 'y.txt');
  assert.equal(extractTargetPath({ tool_name: 'NotebookEdit', tool_input: { notebook_path: 'n.ipynb' } }), 'n.ipynb');
  assert.equal(extractTargetPath({ tool_name: 'Bash', tool_input: { command: 'ls' } }), '');
  assert.equal(extractTargetPath({ tool_name: 'Read', tool_input: { file_path: 'x.txt' } }), '');
});

test('isExempted: prefixo por segmento — não casa prefixo textual solto', () => {
  assert.equal(isExempted('.prismanage/falhas.md'), true);
  assert.equal(isExempted('.prismanage/sub/dir.json'), true);
  assert.equal(isExempted('.prismanageiro/x'), false);
  assert.equal(isExempted('src/index.mjs'), false);
});

test('findContainingWorktree: prefixo mais longo vence (worktrees/ dentro do principal)', () => {
  const entries = [
    { path: '/repo', branch: 'master', isMain: true },
    { path: '/repo/worktrees/foo', branch: 'agent/foo', isMain: false },
  ];
  const hit = findContainingWorktree(entries, '/repo/worktrees/foo/src/a.mjs');
  assert.equal(hit.entry.isMain, false);
  assert.equal(hit.relPath, 'src/a.mjs');
});

// ─── execute() — integração com repo git real ────────────────────────────────

test('execute: bloqueia escrita no dir PRINCIPAL em master (comportamento histórico)', () => {
  const root = tmpDir('mwg-master-');
  const cwd = process.cwd();
  try {
    initRepo(root);
    process.chdir(root);
    const res = execute(writeInput(nodePath.join(root, 'b.txt')));
    assert.ok(res, 'esperava deny');
    assert.match(res.hookSpecificOutput.permissionDecisionReason, /branch protegida 'master'/);
  } finally {
    process.chdir(cwd);
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('execute: bloqueia escrita no dir PRINCIPAL numa branch QUALQUER — não só master/main/detached (gap do isolamento por padrão)', () => {
  const root = tmpDir('mwg-otherbranch-');
  const cwd = process.cwd();
  try {
    initRepo(root);
    // Checkout pra branch EXISTENTE (sem -b) — cenário real: sessão anterior
    // deixou o dir principal numa branch de feature, ou um `git checkout`
    // cru escapou do gate protected-branch (que só intercepta -b/-c).
    git(['checkout', '-q', '-b', 'feat/algo'], { cwd: root });
    git(['checkout', '-q', 'master'], { cwd: root });
    git(['checkout', '-q', 'feat/algo'], { cwd: root }); // agora é um checkout SEM -b
    process.chdir(root);

    const res = execute(writeInput(nodePath.join(root, 'b.txt')));
    assert.ok(res, 'esperava deny — antes do fix isso retornava null (permitido)');
    assert.match(res.hookSpecificOutput.permissionDecisionReason, /branch 'feat\/algo'/);
    assert.match(res.hookSpecificOutput.permissionDecisionReason, /isolamento por padrão/);
  } finally {
    process.chdir(cwd);
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('execute: bloqueia escrita no dir PRINCIPAL detached', () => {
  const root = tmpDir('mwg-detached-');
  const cwd = process.cwd();
  try {
    initRepo(root);
    git(['checkout', '-q', '--detach', 'master'], { cwd: root });
    process.chdir(root);

    const res = execute(writeInput(nodePath.join(root, 'b.txt')));
    assert.ok(res, 'esperava deny');
    assert.match(res.hookSpecificOutput.permissionDecisionReason, /detached/);
  } finally {
    process.chdir(cwd);
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('execute: permite escrita em .prismanage/** no dir principal, mesmo em master', () => {
  const root = tmpDir('mwg-exempt-');
  const cwd = process.cwd();
  try {
    initRepo(root);
    process.chdir(root);

    const res = execute(writeInput(nodePath.join(root, '.prismanage', 'falhas.md')));
    assert.equal(res, null);
  } finally {
    process.chdir(cwd);
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('execute: permite escrita numa worktree ISOLADA, mesmo com cwd do processo no dir principal (regressão edit-hook-ignores-worktree-target)', () => {
  const mainRoot = tmpDir('mwg-main-');
  const wtRoot = tmpDir('mwg-wt-');
  const cwd = process.cwd();
  try {
    initRepo(mainRoot);
    git(['worktree', 'add', '-b', 'agent/foo', wtRoot, 'master'], { cwd: mainRoot });

    // cwd do PROCESSO fica no dir principal — exatamente o cenário que a flaw
    // antiga (pretool-no-files-on-master.mjs sem -C) fazia dar falso-positivo.
    process.chdir(mainRoot);

    const res = execute(writeInput(nodePath.join(wtRoot, 'novo.mjs')));
    assert.equal(res, null, 'worktree isolada é dona da própria árvore — não bloqueia');
  } finally {
    process.chdir(cwd);
    git(['worktree', 'remove', '--force', wtRoot], { cwd: mainRoot, allowFail: true });
    fsSync.rmSync(mainRoot, { recursive: true, force: true });
    fsSync.rmSync(wtRoot, { recursive: true, force: true });
  }
});

test('execute: fora de qualquer worktree do repo (ex.: scratchpad) não dispara', () => {
  const root = tmpDir('mwg-scratch-main-');
  const outside = tmpDir('mwg-scratch-outside-');
  const cwd = process.cwd();
  try {
    initRepo(root);
    process.chdir(root);

    const res = execute(writeInput(nodePath.join(outside, 'notas.md')));
    assert.equal(res, null);
  } finally {
    process.chdir(cwd);
    fsSync.rmSync(root, { recursive: true, force: true });
    fsSync.rmSync(outside, { recursive: true, force: true });
  }
});

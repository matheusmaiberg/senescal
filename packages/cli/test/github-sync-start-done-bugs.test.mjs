/**
 * github-sync-start-done-bugs.test.mjs — auditoria funda start (worktree-first) × done (cleanup #327)
 *
 * Hipóteses verificadas com testes vermelhos-antes/verdes-depois:
 *  1. lease: worktree da MESMA issue sob naming alternativo (legacy `issue-<N>`,
 *     `agent/issue-<N>`, slug antigo de título editado) escapava da detecção —
 *     `findWorktreeForBranch` casa só a branch exata `i<N>-<slug>` atual.
 *  2. slug: truncagem em 40 chars pode terminar em `-`, nome que
 *     `parseIssueWorktreeName` NÃO reconhece; issues distintas nunca colidem
 *     (prefixo `i<N>` difere) e título sem slug cai p/ `i<N>` (guardas).
 *  3. establishBranch: `--here`/in-place reusava silenciosamente worktree
 *     alheia; branch-só-sem-worktree quebrava no `worktree add -b`;
 *     falha de checkout vazava como exceção crua.
 *  4/5. done cleanup: branch `agent/issue-<N>` era deletada pelo BASENAME
 *     (apagava a branch errada ou nenhuma); só a 1ª worktree duplicada era
 *     removida; branch legacy com sufixo (`agent/issue-<N>-fix`) não casava.
 *  6. `--no-cleanup` NÃO está em BOOLEAN_FLAGS (lib/args.mjs — fora do escopo
 *     de edição): antes do posicional, o parser consome o número como VALOR
 *     da flag (`sync done --no-cleanup 473` perdia o 473) e o done só aceitava
 *     `=== true`. Correção local no done: interpretar a flag e recuperar o
 *     posicional consumido. Dry-run do done omitia o cleanup por completo.
 *
 * Rodar: cd packages/cli && node --test test/github-sync-start-done-bugs.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import * as startMod from '../src/github/sync/start.mjs';
import * as doneMod from '../src/github/sync/done.mjs';
import { checkLeaseConflict, establishBranch } from '../src/github/sync/start.mjs';
import { cleanupIssueWorktree } from '../src/github/sync/done.mjs';
import { parseIssueWorktreeName } from '../src/agent/lib/worktree.mjs';
import { parseArgs } from '../src/lib/args.mjs';

// ─── helpers ──────────────────────────────────────────────────────────────────

function makeCtx(root) {
  return {
    paths: { root },
    config: { agents: { worktreesDir: 'worktrees', integrationBranch: 'master', branchPrefix: 'agent/' } },
    log: { info() {}, warn() {}, error() {} },
  };
}

function gitIn(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf-8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} falhou: ${r.stderr}`);
  return r.stdout.trim();
}

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'senescal-bugs-'));
  gitIn(root, ['init', '-b', 'master']);
  gitIn(root, ['config', 'user.email', 'test@example.com']);
  gitIn(root, ['config', 'user.name', 'Test User']);
  writeFileSync(join(root, 'README.md'), '# repo\n', 'utf-8');
  gitIn(root, ['add', 'README.md']);
  gitIn(root, ['commit', '-m', 'initial']);
  return root;
}

function branchExists(root, branch) {
  const r = spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: root });
  return r.status === 0;
}

const randN = () => 700000 + Math.floor(Math.random() * 80000);

// ─── H1: lease escapa sob naming alternativo ─────────────────────────────────

test('H1 lease: helper puro encontra a worktree da issue sob qualquer naming', () => {
  assert.equal(typeof startMod.findIssueWorktreeIn, 'function', 'findIssueWorktreeIn deve existir (puro, sobre a lista)');
  const main = { path: '/repo', branch: null };
  const worktrees = [
    main,
    { path: '/repo/worktrees/issue-42', branch: 'agent/issue-42' },               // agent sync start legacy
    { path: '/repo/worktrees/i42-slug-antigo', branch: 'i42-slug-antigo' },        // título editado depois
    { path: '/repo/worktrees/painel', branch: 'feat/issue-42-fix-login' },         // dir livre + branch legacy c/ sufixo
    { path: '/repo/worktrees/i43-outra', branch: 'i43-outra' },
    { path: '/repo/worktrees/i18n-painel', branch: 'i18n-painel' },
  ];
  const found = worktrees
    .map((w) => startMod.findIssueWorktreeIn([main, w], 42))
    .filter(Boolean);
  assert.equal(found.length, 3, 'as 3 formas da #42 casam; #43 e i18n não');
  assert.equal(startMod.findIssueWorktreeIn(worktrees, 99), null);
});

test('H1 lease: issue in-flight com worktree legacy/agent é recusada (sem --force)', () => {
  assert.equal(typeof startMod.findIssueWorktreeIn, 'function');
  const wt = startMod.findIssueWorktreeIn(
    [{ path: '/repo/worktrees/issue-42', branch: 'agent/issue-42' }], 42,
  );
  const conflict = checkLeaseConflict({ pipelineState: 'implementing', worktree: wt, force: false });
  assert.equal(conflict?.ok, false);
  assert.match(conflict.message, /em andamento/);
});

// ─── H2: slug truncado/colisão/vazio ──────────────────────────────────────────

test('H2 slug: nome truncado em 40 chars nunca termina em hífen nem quebra o parser', () => {
  assert.equal(typeof startMod.buildStartBranchName, 'function');
  // 17 + '-' + 17 = 35 chars de slug; 'i42-' (4) + 35 → o 40º char é o separador.
  const title = `${'a'.repeat(17)} ${'b'.repeat(17)} cc dd`;
  const name = startMod.buildStartBranchName(42, title);
  assert.ok(!name.endsWith('-'), `nome não pode terminar em '-': ${name}`);
  assert.equal(parseIssueWorktreeName(name), 42, `parser deve reconhecer: ${name}`);
});

test('H2 slug (guarda): issues distintas não colidem; título sem slug cai para i<N>', () => {
  assert.equal(typeof startMod.buildStartBranchName, 'function');
  const long = 'alpha beta gamma delta epsilon zeta eta theta';
  const a = startMod.buildStartBranchName(42, long);
  const b = startMod.buildStartBranchName(420, long);
  assert.notEqual(a, b);
  assert.equal(parseIssueWorktreeName(a), 42);
  assert.equal(parseIssueWorktreeName(b), 420);
  assert.equal(startMod.buildStartBranchName(42, '!!! 123 de a o'), 'i42');
});

// ─── H3: establishBranch ──────────────────────────────────────────────────────

test('H3 establishBranch in-place (--here): branch em OUTRA worktree não é reusada em silêncio', async () => {
  const root = makeRepo();
  try {
    const n = randN();
    const branch = `i${n}-elsewhere`;
    const otherWt = join(root, 'worktrees', `i${n}-elsewhere`);
    mkdirSync(join(root, 'worktrees'), { recursive: true });
    gitIn(root, ['worktree', 'add', '-b', branch, otherWt, 'master']);

    const r = await establishBranch(makeCtx(root), {
      mode: 'in-place', branch, issueNumber: n, issueTitle: 'elsewhere', repoRoot: root,
    });
    assert.equal(r.ok, false, '--here dentro de worktree alheia deve falhar claro, não reusar');
    assert.match(r.message, /worktree/i);
    const head = gitIn(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
    assert.notEqual(head, branch, 'branch principal não pode trocar para a alheia');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('H3 establishBranch worktree: reusa worktree legacy/agent da mesma issue (sem provisionar duplicada)', async () => {
  const root = makeRepo();
  try {
    const n = randN();
    const legacyWt = join(root, 'worktrees', `issue-${n}`);
    mkdirSync(join(root, 'worktrees'), { recursive: true });
    gitIn(root, ['worktree', 'add', '-b', `agent/issue-${n}`, legacyWt, 'master']);

    const branch = `i${n}-fix-login`;
    const r = await establishBranch(makeCtx(root), {
      mode: 'worktree', branch, issueNumber: n, issueTitle: 'fix login', repoRoot: root,
    });
    assert.equal(r.ok, true);
    assert.equal(resolve(r.worktreePath), resolve(legacyWt), 'deve reusar a worktree existente da issue, não criar outra');
    assert.equal(branchExists(root, branch), false, 'não deve criar a branch duplicada i<N>-slug');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('H3 establishBranch worktree: branch existente sem worktree é retomada (não quebra no -b)', async () => {
  const root = makeRepo();
  try {
    const n = randN();
    const branch = `i${n}-only-branch`;
    gitIn(root, ['branch', branch]);

    const r = await establishBranch(makeCtx(root), {
      mode: 'worktree', branch, issueNumber: n, issueTitle: 'only branch', repoRoot: root,
    });
    assert.equal(r.ok, true, `branch-só deveria retomar: ${JSON.stringify(r)}`);
    assert.ok(r.worktreePath && existsSync(r.worktreePath));
    const wtBranch = gitIn(r.worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD']);
    assert.equal(wtBranch, branch);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('H3 establishBranch in-place: branch inválida vira {ok:false}, não exceção crua', async () => {
  const root = makeRepo();
  try {
    const r = await establishBranch(makeCtx(root), {
      mode: 'in-place', branch: 'bad..name', issueNumber: 1, issueTitle: 'x', repoRoot: root,
    });
    assert.equal(r.ok, false);
    assert.ok(r.message);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ─── H4/H5: done cleanup ──────────────────────────────────────────────────────

test('H4 done matcher: casa naming alternativo e exclui a worktree principal', () => {
  assert.equal(typeof doneMod.findIssueWorktreesIn, 'function', 'findIssueWorktreesIn puro deve existir');
  const list = [
    { path: '/repo', branch: 'i42-na-principal' },                                  // principal: nunca é alvo
    { path: '/repo/worktrees/painel', branch: 'agent/issue-42-fix' },               // legacy c/ sufixo
    { path: '/repo/.claude/worktrees/i42-slug', branch: 'i42-slug' },               // raiz .claude/worktrees
    { path: '/repo/worktrees/issue-42', branch: 'agent/issue-42' },                 // agent sync start
    { path: '/repo/worktrees/i43-x', branch: 'i43-x' },
  ];
  const found = doneMod.findIssueWorktreesIn(list, 42);
  assert.equal(found.length, 3);
  assert.ok(!found.some((w) => w.path === '/repo'), 'principal excluída');
  assert.equal(doneMod.findIssueWorktreesIn(list, 99).length, 0);
});

test('H5 done cleanup: deleta a branch COMPLETA (agent/issue-<N>), não o basename', async () => {
  const root = makeRepo();
  try {
    const n = randN();
    const wt = join(root, 'worktrees', `issue-${n}`);
    mkdirSync(join(root, 'worktrees'), { recursive: true });
    gitIn(root, ['worktree', 'add', '-b', `agent/issue-${n}`, wt, 'master']);
    gitIn(root, ['branch', `issue-${n}`]); // isca: branch homônima ao basename — NÃO pode ser apagada

    const r = cleanupIssueWorktree(makeCtx(root), n);
    assert.equal(r.removed, true, r.message);
    assert.equal(existsSync(wt), false, 'worktree removida');
    assert.equal(branchExists(root, `agent/issue-${n}`), false, 'branch completa deletada');
    assert.equal(branchExists(root, `issue-${n}`), true, 'branch-isca (basename) NÃO pode ser deletada por engano');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('H4 done cleanup: remove TODAS as worktrees duplicadas da issue', async () => {
  const root = makeRepo();
  try {
    const n = randN();
    mkdirSync(join(root, 'worktrees'), { recursive: true });
    const wtA = join(root, 'worktrees', `i${n}-a`);
    const wtB = join(root, 'worktrees', `issue-${n}`);
    gitIn(root, ['worktree', 'add', '-b', `i${n}-a`, wtA, 'master']);
    gitIn(root, ['worktree', 'add', '-b', `agent/issue-${n}`, wtB, 'master']);

    const r = cleanupIssueWorktree(makeCtx(root), n);
    assert.equal(r.removed, true, r.message);
    assert.equal(existsSync(wtA), false, 'primeira duplicada removida');
    assert.equal(existsSync(wtB), false, 'segunda duplicada removida (antes ficava órfã)');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('H4 done cleanup (guarda): worktree suja é preservada com aviso', async () => {
  const root = makeRepo();
  try {
    const n = randN();
    const wt = join(root, 'worktrees', `i${n}-dirty`);
    mkdirSync(join(root, 'worktrees'), { recursive: true });
    gitIn(root, ['worktree', 'add', '-b', `i${n}-dirty`, wt, 'master']);
    writeFileSync(join(wt, 'scratch.txt'), 'wip\n', 'utf-8');

    const r = cleanupIssueWorktree(makeCtx(root), n);
    assert.equal(r.removed, false);
    assert.equal(existsSync(wt), true, 'suja não pode ser removida');
    assert.match(r.message, /não-commitadas|não removida/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ─── H6: flags ────────────────────────────────────────────────────────────────

test('H6 --no-cleanup: flag presente vira skip mesmo consumida como valor pelo parser', () => {
  assert.equal(typeof doneMod.parseNoCleanupFlag, 'function');
  assert.deepEqual(doneMod.parseNoCleanupFlag({}), { skip: false, consumed: null });
  assert.deepEqual(doneMod.parseNoCleanupFlag({ 'no-cleanup': true }), { skip: true, consumed: null });
  assert.deepEqual(doneMod.parseNoCleanupFlag({ 'no-cleanup': false }), { skip: false, consumed: null });
  assert.deepEqual(doneMod.parseNoCleanupFlag({ 'no-cleanup': 'false' }), { skip: false, consumed: null });
  assert.deepEqual(doneMod.parseNoCleanupFlag({ 'no-cleanup': 473 }), { skip: true, consumed: '473' });
  assert.deepEqual(doneMod.parseNoCleanupFlag({ 'no-cleanup': 'um-titulo' }), { skip: true, consumed: 'um-titulo' });

  // Integração com o parser real: --no-cleanup entrou em BOOLEAN_FLAGS
  // (lib/args.mjs) — o posicional sobrevive e a flag chega `true`.
  const parsed = parseArgs(['--no-cleanup', '473']);
  assert.deepEqual(parsed.positional, ['473']);
  assert.equal(parsed.flags['no-cleanup'], true);
  assert.deepEqual(doneMod.parseNoCleanupFlag(parsed.flags), { skip: true, consumed: null });
});

test('H6 dry-run done: detalhe de cleanup presente, pulado com --no-cleanup, ausente sem issue', () => {
  assert.equal(typeof doneMod.buildCleanupDryRunDetail, 'function');
  assert.match(doneMod.buildCleanupDryRunDetail({ noCleanup: false, headRefName: 'i42-fix' }), /#42/);
  assert.match(doneMod.buildCleanupDryRunDetail({ noCleanup: true, headRefName: 'i42-fix' }), /pulado/i);
  assert.equal(doneMod.buildCleanupDryRunDetail({ noCleanup: false, headRefName: 'master' }), null);
  assert.equal(doneMod.buildCleanupDryRunDetail({ noCleanup: false, headRefName: null }), null);
});

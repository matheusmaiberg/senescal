/**
 * Auditoria prune/GC — bugs reais confirmados em repos TEMPORÁRIOS (os.tmpdir()).
 *
 * Cada teste destrutivo roda só dentro do tmpDir() criado aqui; nada toca o
 * repo real. Rodar: `node --test test/agent-prune-gc.test.mjs`
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import prune from '../src/agent/sync/prune.mjs';
import {
  gatherGcInput,
  listSessions,
  registrySet,
  worktreePath,
  worktreeStatus,
  claudeWorktreesRoot,
} from '../src/agent/lib/worktree.mjs';
import { git } from '../src/lib/git.mjs';

const SCRIPTS_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };
const linkType = () => (process.platform === 'win32' ? 'junction' : 'dir');

function tmpDir(prefix) { return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)); }
function initRepo(dir) {
  git(['init', '-q'], { cwd: dir });
  git(['config', 'user.email', 't@example.com'], { cwd: dir });
  git(['config', 'user.name', 'T'], { cwd: dir });
  git(['config', 'commit.gpgsign', 'false'], { cwd: dir });
}
function makeCtx({ root, flags = {}, positional = [], config = {} }) {
  return { log: noopLog, paths: { root, scripts: SCRIPTS_DIR }, config, args: { positional, flags, dryRun: flags['dry-run'] === true } };
}
function repoOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  return root;
}
function cleanup(root) { fsSync.rmSync(root, { recursive: true, force: true }); }
function branchExists(root, name) {
  return git(['show-ref', '--verify', '--quiet', `refs/heads/${name}`], { cwd: root, allowFail: true }).ok;
}

// ── H5/H6 (regressão — PASSAVA antes neste Node/Windows: rmSync não segue
// junction; fica o teste-guardia): dangling com junction node_modules -> alvo.
// prune apaga dangling via rmSync recursive SEM unlinkNodeModulesLinks antes
// (issue/nested fazem unlink; toDelete não). Vitima deve sobreviver.
test('H5 regressão: prune de dangling com junction node_modules NÃO apaga o alvo do junction', async () => {
  const root = repoOnMaster('gc-dangling-junction-');
  try {
    const victim = nodePath.join(root, 'victim-nm');
    fsSync.mkdirSync(victim, { recursive: true });
    fsSync.writeFileSync(nodePath.join(victim, 'marker.txt'), 'KEEP ME');
    const dangling = nodePath.join(root, 'worktrees', 'dangling-jn');
    fsSync.mkdirSync(dangling, { recursive: true });
    fsSync.writeFileSync(nodePath.join(dangling, 'leftover.txt'), 'residuo');
    fsSync.symlinkSync(victim, nodePath.join(dangling, 'node_modules'), linkType());

    const ctx = makeCtx({ root });
    const r = await prune.run(ctx);
    assert.equal(fsSync.existsSync(nodePath.join(victim, 'marker.txt')), true, `alvo do junction apagado! removed=${r.removed} failed=${r.failed}`);
    assert.equal(fsSync.readFileSync(nodePath.join(victim, 'marker.txt'), 'utf8'), 'KEEP ME');
  } finally { cleanup(root); }
});

// ── H6: entrada symlink/junction DIRETA sob worktrees/ apontando para fora
test('H6 regressão: prune NÃO apaga o alvo de symlink/junction direto sob worktrees/', async () => {
  const root = repoOnMaster('gc-direct-link-');
  try {
    const victim = nodePath.join(root, 'victim-dir');
    fsSync.mkdirSync(victim, { recursive: true });
    fsSync.writeFileSync(nodePath.join(victim, 'marker.txt'), 'KEEP ME');
    fsSync.mkdirSync(nodePath.join(root, 'worktrees'), { recursive: true });
    fsSync.symlinkSync(victim, nodePath.join(root, 'worktrees', 'linkdir'), linkType());

    const r = await prune.run(makeCtx({ root }));
    assert.equal(fsSync.existsSync(nodePath.join(victim, 'marker.txt')), true, `alvo do link direto apagado! removed=${r.removed}`);
    assert.equal(fsSync.readFileSync(nodePath.join(victim, 'marker.txt'), 'utf8'), 'KEEP ME');
  } finally { cleanup(root); }
});

// ── H-branch: delecao de branch no nested usa basename (split('/').pop())
// branch real feat/inner-x; branch homonima curta inner-x (outra branch) nao pode sumir.
test('BUG branch: prune nested apaga a branch REAL (feat/inner-x), nao a homonima curta', async () => {
  const root = repoOnMaster('gc-nested-branch-');
  try {
    const ctx = makeCtx({ root });
    // pai ide
    git(['branch', '-q', 'agent/ide'], { cwd: root });
    git(['worktree', 'add', '-q', worktreePath(ctx, 'ide'), 'agent/ide'], { cwd: root });
    registrySet(ctx, 'ide', { path: worktreePath(ctx, 'ide'), branch: 'agent/ide', base: 'master' });
    // nested dentro do pai, branch com prefixo de tipo
    const nestedPath = nodePath.join(worktreePath(ctx, 'ide'), 'worktrees', 'inner');
    git(['worktree', 'add', '-q', '-b', 'feat/inner-x', nestedPath, 'master'], { cwd: root });
    // branch curta homonima, apontando pro master (deletavel por -d se atacada)
    git(['branch', '-q', 'inner-x', 'master'], { cwd: root });

    const r = await prune.run(makeCtx({ root }));
    assert.equal(branchExists(root, 'inner-x'), true, `branch homonima apagada por engano! removed=${r.removed} failed=${r.failed}`);
    assert.equal(branchExists(root, 'feat/inner-x'), false, 'branch real da nested deveria ter sido apagada');
  } finally { cleanup(root); }
});

// ── H4a: mesma worktree git sob .claude/worktrees na branch agent/* aparece 2x em listSessions
test('BUG H4: listSessions nao duplica path que e agente senescal sob .claude/worktrees', () => {
  const root = repoOnMaster('gc-dual-path-');
  try {
    const ctx = makeCtx({ root });
    const claudeRoot = claudeWorktreesRoot(ctx);
    fsSync.mkdirSync(claudeRoot, { recursive: true });
    const p = nodePath.join(claudeRoot, 'dual');
    git(['worktree', 'add', '-q', '-b', 'agent/dual', p, 'master'], { cwd: root });

    const sessions = listSessions(ctx);
    const forPath = sessions.filter((s) => nodePath.resolve(s.path) === nodePath.resolve(p));
    assert.equal(forPath.length, 1, `path duplicado em listSessions: ${JSON.stringify(forPath.map((s) => s.id))}`);
  } finally { cleanup(root); }
});

// ── H4b: ids claude colidem quando nome derivado colide (branch worktree-same num dir, outro dir 'same')
test('BUG H4: listSessions gera ids claude unicos mesmo com nome derivado colidindo', () => {
  const root = repoOnMaster('gc-claude-id-');
  try {
    const ctx = makeCtx({ root });
    const claudeRoot = claudeWorktreesRoot(ctx);
    fsSync.mkdirSync(claudeRoot, { recursive: true });
    git(['worktree', 'add', '-q', '-b', 'worktree-same', nodePath.join(claudeRoot, 'otherdir'), 'master'], { cwd: root });
    git(['worktree', 'add', '-q', '-b', 'feat/other', nodePath.join(claudeRoot, 'same'), 'master'], { cwd: root });

    const claude = listSessions(ctx).filter((s) => s.source === 'claude-code');
    assert.equal(claude.length, 2, 'duas sessoes claude');
    assert.equal(new Set(claude.map((s) => s.id)).size, 2, `ids duplicados: ${claude.map((s) => s.id).join(',')}`);
  } finally { cleanup(root); }
});

// ── H1b: worktreeStatus fail-open — dir existente nao-git reporta clean:true
test('BUG status: worktreeStatus em dir nao-git existente NAO reporta clean', () => {
  const root = tmpDir('gc-status-nogit-');
  try {
    fsSync.writeFileSync(nodePath.join(root, 'f.txt'), 'x');
    const ctx = makeCtx({ root });
    const st = worktreeStatus(ctx, root);
    assert.equal(st.clean, false, `status deveria ser sujo/incerto, veio clean: ${JSON.stringify(st)}`);
  } finally { cleanup(root); }
});

// ── Regressoes / hipoteses a descartar ──────────────────────────────────────

test('H4 descartada: branch worktree-* FORA de .claude/worktrees nao vira sessao claude', () => {
  const root = repoOnMaster('gc-outside-claude-');
  try {
    const ctx = makeCtx({ root });
    const outside = nodePath.join(root, 'external-sess');
    git(['worktree', 'add', '-q', '-b', 'worktree-ext', outside, 'master'], { cwd: root });
    const sessions = listSessions(ctx);
    assert.equal(sessions.some((s) => s.source === 'claude-code'), false);
  } finally { cleanup(root); }
});

test('H3 descartada: cherry-pick (tip nao-ancestral) NAO e absorvida em gatherGcInput', () => {
  const root = repoOnMaster('gc-cherrypick-');
  try {
    const ctx = makeCtx({ root });
    git(['branch', '-q', 'agent/cherry'], { cwd: root });
    const wt = worktreePath(ctx, 'cherry');
    git(['worktree', 'add', '-q', wt, 'agent/cherry'], { cwd: root });
    fsSync.writeFileSync(nodePath.join(wt, 'feat.txt'), 'feat');
    git(['add', 'feat.txt'], { cwd: wt });
    git(['commit', '-q', '-m', 'feat'], { cwd: wt });
    // cherry-pick do unico commit para master: conteudo absorvido, tip NAO ancestral
    const sha = git(['rev-parse', 'HEAD'], { cwd: wt }).stdout.trim();
    git(['cherry-pick', sha], { cwd: root });
    const { mergedBranches } = gatherGcInput(ctx);
    assert.equal(mergedBranches.has('agent/cherry'), false, 'cherry-pick nao deve contar como merged');
  } finally { cleanup(root); }
});

test('H1: nested com arquivo untracked e dirty — prune sem --force preserva', async () => {
  const root = repoOnMaster('gc-nested-dirty-');
  try {
    const ctx = makeCtx({ root });
    git(['branch', '-q', 'agent/ide'], { cwd: root });
    git(['worktree', 'add', '-q', worktreePath(ctx, 'ide'), 'agent/ide'], { cwd: root });
    registrySet(ctx, 'ide', { path: worktreePath(ctx, 'ide'), branch: 'agent/ide', base: 'master' });
    const nestedPath = nodePath.join(worktreePath(ctx, 'ide'), 'worktrees', 'inner');
    git(['worktree', 'add', '-q', '-b', 'agent/inner', nestedPath, 'master'], { cwd: root });
    fsSync.writeFileSync(nodePath.join(nestedPath, 'untracked.txt'), 'trabalho');

    await prune.run(makeCtx({ root }));
    assert.ok(fsSync.existsSync(nodePath.join(nestedPath, 'untracked.txt')), 'untracked em nested nao pode sumir sem --force');
    assert.equal(branchExists(root, 'agent/inner'), true);
  } finally { cleanup(root); }
});

test('H2: _integration e worktree principal nao sao removidas pelo prune', async () => {
  const root = repoOnMaster('gc-integration-');
  try {
    const intPath = nodePath.join(root, 'worktrees', '_integration');
    git(['worktree', 'add', '-q', '--detach', intPath, 'master'], { cwd: root });
    await prune.run(makeCtx({ root }));
    assert.ok(fsSync.existsSync(intPath), '_integration viva nao pode ser removida');
    assert.ok(fsSync.existsSync(nodePath.join(root, 'a.txt')), 'principal intacta');
  } finally { cleanup(root); }
});

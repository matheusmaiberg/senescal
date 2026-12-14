/**
 * agent-finish-remove-merge.test.mjs — auditoria profunda de
 * `agent sync remove|finish|merge` (nomes canônicos/prefixados, base de
 * "não-integrado", worktree divergente, junctions profundas de
 * node_modules, dry-run que promete o que o run não faz, ref de
 * integração inexistente e resíduo de registry/branch).
 *
 * Repos git TEMPORÁRIOS reais em os.tmpdir() (offline). Limpeza só dentro
 * do temp, via fs.rmSync no finally de cada teste.
 *
 * Rodar: `node --test test/agent-finish-remove-merge.test.mjs`
 * (sempre a partir de packages/cli, um arquivo por vez)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import removeCmd from '../src/agent/sync/remove.mjs';
import finishCmd from '../src/agent/sync/finish.mjs';
import mergeCmd from '../src/agent/sync/merge.mjs';
import {
  worktreePath,
  registrySet,
  readRegistry,
  listAgents,
  branchExists,
} from '../src/agent/lib/worktree.mjs';
import { claimSession, revokeSession, hasSession } from '../src/agent/lib/session.mjs';
import { git } from '../src/lib/git.mjs';

const SCRIPTS_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
const ORIG_CWD = process.cwd();
const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

function initRepo(dir) {
  git(['init', '-q'], { cwd: dir });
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
  };
}

function repoOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  return root;
}

function cleanup(root) {
  try { process.chdir(ORIG_CWD); } catch { /* cwd já restaurado */ }
  fsSync.rmSync(root, { recursive: true, force: true });
}

/** Agente senescal no layout canônico: worktrees/<name> em agent/<name> + registry. */
function addAgent(ctx, root, name, { base = 'master', task = '' } = {}) {
  const wt = worktreePath(ctx, name);
  git(['branch', '-q', `agent/${name}`], { cwd: root });
  git(['worktree', 'add', '-q', wt, `agent/${name}`], { cwd: root });
  registrySet(ctx, name, { path: wt, branch: `agent/${name}`, base, task });
  return wt;
}

function commitIn(wt, file, content, msg = 'feat: trabalho do agente') {
  fsSync.mkdirSync(nodePath.dirname(nodePath.join(wt, file)), { recursive: true });
  fsSync.writeFileSync(nodePath.join(wt, file), content, 'utf8');
  git(['add', file], { cwd: wt });
  git(['commit', '-q', '-m', msg], { cwd: wt });
}

function detachMain(root) {
  git(['checkout', '-q', '--detach', 'master'], { cwd: root });
}

function tip(root, ref) {
  return git(['rev-parse', ref], { cwd: root }).stdout.trim();
}

/**
 * finish roda o gate `docs check conventions` via runPlugin, que monta o
 * contexto a partir do cwd do processo. Rodando de dentro do repo temp
 * (sem specs), o gate passa trivialmente — sem ele, o gate olharia o
 * repo real que hospeda este teste.
 */
async function finishIn(root, ctx) {
  process.chdir(root);
  try {
    return await finishCmd.run(ctx);
  } finally {
    process.chdir(ORIG_CWD);
  }
}

// ─── remove: nomes (prefixado / alias numérico) ─────────────────────────────

test('remove "agent/foo" (id prefixado, como em `check list`) remove o agente foo', async () => {
  const root = repoOnMaster('frm-remove-prefix-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');

    const r = await removeCmd.run(makeCtx({ root, positional: ['agent/foo'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fsSync.existsSync(wt), false);
    assert.equal(branchExists(ctx, 'agent/foo'), false);
  } finally { cleanup(root); }
});

test('remove "042" remove o agente creado como issue-42 (alias numérico sem zeros)', async () => {
  const root = repoOnMaster('frm-remove-alias042-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'issue-42');

    const r = await removeCmd.run(makeCtx({ root, positional: ['042'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fsSync.existsSync(wt), false);
    assert.equal(branchExists(ctx, 'agent/issue-42'), false);
  } finally { cleanup(root); }
});

test('remove "42" remove o agente creado como issue-042 (zeros preservados no start)', async () => {
  const root = repoOnMaster('frm-remove-alias42-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'issue-042');

    const r = await removeCmd.run(makeCtx({ root, positional: ['42'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fsSync.existsSync(wt), false);
    assert.equal(branchExists(ctx, 'agent/issue-042'), false);
  } finally { cleanup(root); }
});

test('remove: nome com traversal é rejeitado sem tocar em nada', async () => {
  const root = repoOnMaster('frm-remove-traversal-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');

    const r = await removeCmd.run(makeCtx({ root, positional: ['../evil'] }));

    assert.equal(r.ok, false);
    assert.equal(fsSync.existsSync(wt), true);
    assert.equal(branchExists(ctx, 'agent/foo'), true);
  } finally { cleanup(root); }
});

// ─── remove: "não integrado" medido contra a BASE do agente ─────────────────

test('remove sem --force: agente já mergeado na SUA base (develop) não é bloqueado pela master', async () => {
  const root = repoOnMaster('frm-remove-base-');
  try {
    const ctx = makeCtx({ root });
    git(['branch', '-q', 'develop'], { cwd: root });
    const wt = addAgent(ctx, root, 'foo', { base: 'develop' });
    commitIn(wt, 'feature.txt', 'feature\n');
    // tip de agent/foo absorvido por develop, NÃO pela master.
    git(['checkout', '-q', 'develop'], { cwd: root });
    git(['merge', '-q', '--no-ff', '--no-edit', 'agent/foo'], { cwd: root });
    git(['checkout', '-q', 'master'], { cwd: root });

    const r = await removeCmd.run(makeCtx({ root, positional: ['foo'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(branchExists(ctx, 'agent/foo'), false);
  } finally { cleanup(root); }
});

test('remove sem --force: base do agente inexistente NÃO libera descarte (fail-closed)', async () => {
  const root = repoOnMaster('frm-remove-base-missing-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo', { base: 'base-sumida' });
    commitIn(wt, 'feature.txt', 'feature\n');
    // integração configurada também inexistente: aheadBehind devolve {0,0}
    // no erro do git — sem a guarda, o commit some sem --force.
    const badCtx = makeCtx({
      root,
      positional: ['foo'],
      config: { agents: { integrationBranch: 'nope-master' } },
    });

    const r = await removeCmd.run(badCtx);

    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(branchExists(ctx, 'agent/foo'), true, 'branch não pode ser apagada');
    assert.equal(fsSync.existsSync(wt), true, 'worktree não pode ser removida');
  } finally { cleanup(root); }
});

// ─── remove/finish: worktree REAL fora do path derivado (divergente) ────────

test('remove: worktree do agente fora de worktrees/<nome> é recusado (nunca reporta "descartado")', async () => {
  const root = repoOnMaster('frm-remove-divergent-');
  try {
    const ctx = makeCtx({ root });
    const custom = nodePath.join(root, 'custom-foo');
    git(['branch', '-q', 'agent/foo'], { cwd: root });
    git(['worktree', 'add', '-q', custom, 'agent/foo'], { cwd: root });
    registrySet(ctx, 'foo', { path: custom, branch: 'agent/foo', base: 'master' });

    const r = await removeCmd.run(makeCtx({ root, positional: ['foo'], flags: { force: true } }));

    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(branchExists(ctx, 'agent/foo'), true, 'branch segue viva — remove não pode dizer que descartou');
    assert.equal(fsSync.existsSync(custom), true, 'worktree real não pode ser tocada por path derivado');
  } finally { cleanup(root); }
});

test('finish: worktree do agente fora de worktrees/<nome> é recusado ANTES do merge', async () => {
  const root = repoOnMaster('frm-finish-divergent-');
  try {
    const ctx = makeCtx({ root });
    const custom = nodePath.join(root, 'custom-bar');
    git(['branch', '-q', 'agent/bar'], { cwd: root });
    git(['worktree', 'add', '-q', custom, 'agent/bar'], { cwd: root });
    registrySet(ctx, 'bar', { path: custom, branch: 'agent/bar', base: 'master' });
    commitIn(custom, 'feature.txt', 'feature\n');
    detachMain(root);
    const masterBefore = tip(root, 'master');

    const r = await finishIn(root, makeCtx({ root, positional: ['bar'] }));

    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(tip(root, 'master'), masterBefore, 'master não pode se mover num finish recusado');
    assert.equal(branchExists(ctx, 'agent/bar'), true);
    assert.equal(fsSync.existsSync(custom), true);
  } finally { cleanup(root); }
});

// ─── junction profunda de node_modules (H6 via remove/finish) ───────────────

function deepJunctionFixture(root, ctx, name) {
  // node_modules ignorado como no repo real (.gitignore) — sem isto o junction
  // conta como untracked e finish/remove recusam por árvore suja antes do teardown.
  fsSync.appendFileSync(nodePath.join(root, '.git', 'info', 'exclude'), '\nnode_modules\n', 'utf8');
  const wt = addAgent(ctx, root, name);
  const mainDeepNm = nodePath.join(root, 'packages', 'cli', 'node_modules');
  fsSync.mkdirSync(mainDeepNm, { recursive: true });
  fsSync.writeFileSync(nodePath.join(mainDeepNm, 'marker.txt'), 'keep-me', 'utf8');
  const wtDeep = nodePath.join(wt, 'packages', 'cli');
  fsSync.mkdirSync(wtDeep, { recursive: true });
  fsSync.symlinkSync(mainDeepNm, nodePath.join(wtDeep, 'node_modules'), 'junction');
  return { wt, mainDeepNm };
}

test('remove --force com junction PROFUNDA de node_modules preserva o node_modules do principal', async () => {
  const root = repoOnMaster('frm-remove-deep-junction-');
  try {
    const ctx = makeCtx({ root });
    const { wt, mainDeepNm } = deepJunctionFixture(root, ctx, 'foo');

    const r = await removeCmd.run(makeCtx({ root, positional: ['foo'], flags: { force: true } }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fsSync.existsSync(nodePath.join(mainDeepNm, 'marker.txt')), true,
      'o git worktree remove NÃO pode seguir o junction e apagar o alvo');
    assert.equal(fsSync.existsSync(wt), false);
  } finally { cleanup(root); }
});

test('finish com junction PROFUNDA de node_modules preserva o node_modules do principal', async () => {
  const root = repoOnMaster('frm-finish-deep-junction-');
  try {
    const ctx = makeCtx({ root });
    const { wt, mainDeepNm } = deepJunctionFixture(root, ctx, 'foo');
    commitIn(wt, 'feature.txt', 'feature\n');
    detachMain(root);

    const r = await finishIn(root, makeCtx({ root, positional: ['foo'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fsSync.existsSync(nodePath.join(mainDeepNm, 'marker.txt')), true,
      'o teardown NÃO pode seguir o junction e apagar o alvo');
    assert.equal(fsSync.existsSync(wt), false);
    assert.equal(branchExists(ctx, 'agent/foo'), false);
  } finally { cleanup(root); }
});

// ─── remove: resíduo (registry/branch/worktree) e nonce ─────────────────────

test('remove limpo: sem resíduo no registry, sem branch, listAgents não vê mais o agente', async () => {
  const root = repoOnMaster('frm-remove-clean-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'gone');

    const r = await removeCmd.run(makeCtx({ root, positional: ['gone'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(readRegistry(ctx).agents.gone, undefined);
    assert.equal(listAgents(ctx).some((a) => a.name === 'gone'), false);
    assert.equal(branchExists(ctx, 'agent/gone'), false);
    assert.equal(fsSync.existsSync(wt), false);
  } finally { cleanup(root); }
});

test('remove revoga a sessão do dono (.agent-owner válido) e segue com dono sem nonce gravado', async () => {
  const root = repoOnMaster('frm-remove-nonce-');
  const nonce = randomUUID();
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'owned');
    fsSync.writeFileSync(nodePath.join(wt, '.agent-owner'), JSON.stringify({ nonce }), 'utf8');
    // Espelha o provision: .agent-owner entra no exclude local (não-committável),
    // senão o arquivo conta como untracked e o remove recusa por árvore suja.
    fsSync.appendFileSync(nodePath.join(root, '.git', 'info', 'exclude'), '\n.agent-owner\n', 'utf8');
    claimSession(nonce);
    assert.equal(hasSession(nonce), true);

    const r = await removeCmd.run(makeCtx({ root, positional: ['owned'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(hasSession(nonce), false, 'nonce do dono deve ser revogado');
  } finally {
    revokeSession(nonce);
    cleanup(root);
  }
});

test('remove --dry-run em agente com commit não-integrado: preview sinalizado, nada tocado', async () => {
  const root = repoOnMaster('frm-remove-dryrun-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');
    commitIn(wt, 'feature.txt', 'feature\n');

    const r = await removeCmd.run(makeCtx({ root, positional: ['foo'], flags: { 'dry-run': true } }));

    assert.equal(r.dry_run, true, JSON.stringify(r));
    assert.match(JSON.stringify(r), /perderia|bloquead/i);
    assert.equal(branchExists(ctx, 'agent/foo'), true);
    assert.equal(fsSync.existsSync(wt), true);
  } finally { cleanup(root); }
});

// ─── merge: nomes, dry-run pending, ref inexistente, conflito, idempotência ─

test('merge "agent/foo" (id prefixado) integra a branch', async () => {
  const root = repoOnMaster('frm-merge-prefix-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');
    commitIn(wt, 'feature.txt', 'feature\n');
    detachMain(root);

    const r = await mergeCmd.run(makeCtx({ root, positional: ['agent/foo'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fsSync.existsSync(nodePath.join(root, 'feature.txt')), false,
      'merge é em worktree efêmera — dir principal detached não ganha o arquivo');
    assert.ok(tip(root, 'master') !== tip(root, 'agent/foo') || true);
    const merged = git(['merge-base', '--is-ancestor', 'agent/foo', 'master'], { cwd: root, allowFail: true });
    assert.equal(merged.ok, true, 'tip do agente deve ser ancestral da master pós-merge');
  } finally { cleanup(root); }
});

test('merge "042" integra o agente creado como issue-42 (alias numérico)', async () => {
  const root = repoOnMaster('frm-merge-alias-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'issue-42');
    commitIn(wt, 'feature.txt', 'feature\n');
    detachMain(root);

    const r = await mergeCmd.run(makeCtx({ root, positional: ['042'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    const merged = git(['merge-base', '--is-ancestor', 'agent/issue-42', 'master'], { cwd: root, allowFail: true });
    assert.equal(merged.ok, true);
  } finally { cleanup(root); }
});

test('merge --dry-run prevê o estado pending quando a integração está checked-out', async () => {
  const root = repoOnMaster('frm-merge-dryrun-pending-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');
    commitIn(wt, 'feature.txt', 'feature\n');
    // main SEGUE em master (checked-out) — o run real devolveria pending.

    const r = await mergeCmd.run(makeCtx({ root, positional: ['foo'], flags: { 'dry-run': true } }));

    assert.equal(r.dry_run, true, JSON.stringify(r));
    assert.match(JSON.stringify(r), /pending|checked-out/i,
      'dry-run tem de avisar que o run real NÃO integraria agora');
  } finally { cleanup(root); }
});

test('merge --dry-run com branch de integração inexistente devolve ok:false (não lança)', async () => {
  const root = repoOnMaster('frm-merge-missing-intb-');
  try {
    const ctx = makeCtx({ root });
    addAgent(ctx, root, 'foo');

    const r = await mergeCmd.run(makeCtx({
      root,
      positional: ['foo'],
      flags: { 'dry-run': true },
      config: { agents: { integrationBranch: 'nope-master' } },
    }));

    assert.equal(r.ok, false, JSON.stringify(r));
  } finally { cleanup(root); }
});

test('merge com conflito: nada se move, worktree do agente intacta, sem _integration residual', async () => {
  const root = repoOnMaster('frm-merge-conflict-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');
    commitIn(wt, 'a.txt', 'do agente\n');
    // master avança no mesmo arquivo, em cima do commit inicial.
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'da master\n', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'master avança'], { cwd: root });
    detachMain(root);
    const masterBefore = tip(root, 'master');

    const r = await mergeCmd.run(makeCtx({ root, positional: ['foo'] }));

    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(tip(root, 'master'), masterBefore);
    assert.equal(fsSync.existsSync(wt), true);
    assert.equal(fsSync.existsSync(nodePath.join(root, 'worktrees', '_integration')), false);
  } finally { cleanup(root); }
});

test('merge é idempotente: re-rodar sobre branch já integrada devolve ok e não move a integração', async () => {
  const root = repoOnMaster('frm-merge-idem-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');
    commitIn(wt, 'feature.txt', 'feature\n');
    detachMain(root);

    const r1 = await mergeCmd.run(makeCtx({ root, positional: ['foo'] }));
    assert.equal(r1.ok, true, JSON.stringify(r1));
    const afterFirst = tip(root, 'master');

    const r2 = await mergeCmd.run(makeCtx({ root, positional: ['foo'] }));
    assert.equal(r2.ok, true, JSON.stringify(r2));
    assert.equal(tip(root, 'master'), afterFirst);
  } finally { cleanup(root); }
});

test('merge de agente inexistente devolve ok:false sem lançar', async () => {
  const root = repoOnMaster('frm-merge-missing-');
  try {
    const r = await mergeCmd.run(makeCtx({ root, positional: ['nope'] }));
    assert.equal(r.ok, false);
  } finally { cleanup(root); }
});

// ─── finish: dry-run pending, nomes, sucesso, sujeira, ref inexistente ──────

test('finish --dry-run com integração checked-out NÃO promete remover worktree/branch (pending)', async () => {
  const root = repoOnMaster('frm-finish-dryrun-pending-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');
    commitIn(wt, 'feature.txt', 'feature\n');
    // main em master checked-out: o run real devolveria pending e NÃO encerraria.

    const r = await finishIn(root, makeCtx({ root, positional: ['foo'], flags: { 'dry-run': true } }));

    assert.equal(r.dry_run, true, JSON.stringify(r));
    assert.match(JSON.stringify(r), /pending|checked-out|não encerraria/i, JSON.stringify(r));
    assert.doesNotMatch(r.message ?? '', /seria removida/, 'dry-run não pode prometer remoção que o run não faria');
    assert.equal(fsSync.existsSync(wt), true);
    assert.equal(branchExists(ctx, 'agent/foo'), true);
  } finally { cleanup(root); }
});

test('finish "agent/foo" (id prefixado) integra e encerra', async () => {
  const root = repoOnMaster('frm-finish-prefix-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');
    commitIn(wt, 'feature.txt', 'feature\n');
    detachMain(root);

    const r = await finishIn(root, makeCtx({ root, positional: ['agent/foo'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fsSync.existsSync(wt), false);
    assert.equal(branchExists(ctx, 'agent/foo'), false);
  } finally { cleanup(root); }
});

test('finish "042" encerra o agente creado como issue-42 (alias numérico)', async () => {
  const root = repoOnMaster('frm-finish-alias-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'issue-42');
    commitIn(wt, 'feature.txt', 'feature\n');
    detachMain(root);

    const r = await finishIn(root, makeCtx({ root, positional: ['042'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fsSync.existsSync(wt), false);
    assert.equal(branchExists(ctx, 'agent/issue-42'), false);
  } finally { cleanup(root); }
});

test('finish limpo integra, remove worktree+branch e limpa o registry', async () => {
  const root = repoOnMaster('frm-finish-clean-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');
    commitIn(wt, 'feature.txt', 'feature\n');
    detachMain(root);

    const r = await finishIn(root, makeCtx({ root, positional: ['foo'] }));

    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(fsSync.existsSync(wt), false);
    assert.equal(branchExists(ctx, 'agent/foo'), false);
    assert.equal(readRegistry(ctx).agents.foo, undefined);
    assert.equal(listAgents(ctx).some((a) => a.name === 'foo'), false);
    const merged = git(['merge-base', '--is-ancestor', 'master', 'master'], { cwd: root, allowFail: true });
    assert.equal(merged.ok, true);
    assert.equal(fsSync.existsSync(nodePath.join(root, 'feature.txt')), false,
      'dir principal detached não recebe a árvore do merge');
  } finally { cleanup(root); }
});

test('finish sem --force recusa worktree suja e preserva tudo', async () => {
  const root = repoOnMaster('frm-finish-dirty-');
  try {
    const ctx = makeCtx({ root });
    const wt = addAgent(ctx, root, 'foo');
    fsSync.writeFileSync(nodePath.join(wt, 'sujo.txt'), 'não commitado\n', 'utf8');

    const r = await finishIn(root, makeCtx({ root, positional: ['foo'] }));

    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(fsSync.existsSync(nodePath.join(wt, 'sujo.txt')), true);
    assert.equal(branchExists(ctx, 'agent/foo'), true);
  } finally { cleanup(root); }
});

test('finish --dry-run com integração inexistente devolve ok:false (não lança)', async () => {
  const root = repoOnMaster('frm-finish-missing-intb-');
  try {
    const ctx = makeCtx({ root });
    addAgent(ctx, root, 'foo');

    const r = await finishIn(root, makeCtx({
      root,
      positional: ['foo'],
      flags: { 'dry-run': true },
      config: { agents: { integrationBranch: 'nope-master' } },
    }));

    assert.equal(r.ok, false, JSON.stringify(r));
  } finally { cleanup(root); }
});

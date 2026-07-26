/**
 * Testes da visibilidade de sessões — ancoragem na worktree principal (RAD-002),
 * listSessions (RAD-001/006) e a fronteira destrutiva (RAD-010).
 *
 * Usa repositórios git TEMPORÁRIOS reais (offline). O ponto central: rodar de
 * dentro de uma worktree VINCULADA deve produzir o MESMO inventário que rodar da
 * principal — hoje o cwd contaminava a descoberta.
 *
 * Rodar: `node --test`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  mainWorktreePath,
  worktreesRoot,
  claudeWorktreesRoot,
  gatherGcInput,
  reconcileGc,
  listSessions,
  agentFiles,
  detectOverlaps,
  worktreePath,
  registrySet,
  registryDelete,
} from '../src/agent/lib/worktree.mjs';
import { KIND } from '../src/agent/lib/worktrees.mjs';
import listCmd from '../src/agent/check/list.mjs';
import prune from '../src/agent/sync/prune.mjs';
import statusCmd from '../src/agent/check/status.mjs';
import sessionCmd from '../src/agent/check/session.mjs';
import removeCmd from '../src/agent/sync/remove.mjs';
import { git } from '../src/lib/git.mjs';

/** Cria um agente prismanage (worktrees/<name> na branch agent/<name>). */
function addAgent(ctx, root, name) {
  git(['branch', '-q', `agent/${name}`], { cwd: root });
  git(['worktree', 'add', '-q', worktreePath(ctx, name), `agent/${name}`], { cwd: root });
  registrySet(ctx, name, { path: worktreePath(ctx, name), branch: `agent/${name}`, base: 'master' });
}

/** Cria uma sessão claude-code (.claude/worktrees/<dir> na branch worktree-<slug>). */
function addClaudeSession(ctx, root, dir, branch) {
  const claudeRoot = claudeWorktreesRoot(ctx);
  fsSync.mkdirSync(claudeRoot, { recursive: true });
  git(['worktree', 'add', '-q', '-b', branch, nodePath.join(claudeRoot, dir), 'master'], { cwd: root });
  return nodePath.join(claudeRoot, dir);
}

const SCRIPTS_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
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

// ─── TG-01 / RAD-002: ancoragem na worktree principal ────────────────────────

test('mainWorktreePath: da principal retorna a própria raiz', () => {
  const root = repoOnMaster('rad-anchor-main-');
  const ctx = makeCtx({ root });
  assert.equal(nodePath.resolve(mainWorktreePath(ctx)), nodePath.resolve(root));
});

test('RAD-002: descoberta de dentro de worktree vinculada == da principal', () => {
  const root = repoOnMaster('rad-anchor-linked-');
  const mainCtx = makeCtx({ root });

  // Cria um agente prismanage (worktrees/alive) e uma sessão claude-code (.claude/worktrees/sess).
  git(['branch', '-q', 'agent/alive'], { cwd: root });
  git(['worktree', 'add', '-q', worktreePath(mainCtx, 'alive'), 'agent/alive'], { cwd: root });
  registrySet(mainCtx, 'alive', { path: worktreePath(mainCtx, 'alive'), branch: 'agent/alive', base: 'master' });

  const claudeRoot = claudeWorktreesRoot(mainCtx);
  fsSync.mkdirSync(claudeRoot, { recursive: true });
  const sessPath = nodePath.join(claudeRoot, 'sess');
  git(['worktree', 'add', '-q', '-b', 'worktree-sess', sessPath, 'master'], { cwd: root });

  // ctx ancorado na worktree VINCULADA (o agente 'alive').
  const linkedCtx = makeCtx({ root: worktreePath(mainCtx, 'alive') });

  // roots resolvem para a PRINCIPAL, não para dentro da vinculada.
  assert.equal(nodePath.resolve(worktreesRoot(linkedCtx)), nodePath.resolve(worktreesRoot(mainCtx)));
  assert.equal(nodePath.resolve(claudeWorktreesRoot(linkedCtx)), nodePath.resolve(claudeWorktreesRoot(mainCtx)));

  // gatherGcInput produz o mesmo inventário de worktrees (mesmos paths).
  const fromMain = gatherGcInput(mainCtx).worktrees.map((w) => nodePath.resolve(w.path)).sort();
  const fromLinked = gatherGcInput(linkedCtx).worktrees.map((w) => nodePath.resolve(w.path)).sort();
  assert.deepEqual(fromLinked, fromMain);
  assert.ok(fromMain.length >= 3, 'principal + agente + sessão claude');
});

test('RAD-002 fallback: fora de repo git usa ctx.paths.root', () => {
  const root = tmpDir('rad-anchor-nogit-');
  const ctx = makeCtx({ root });
  // Sem repo git, listWorktrees devolve [] → mainWorktreePath cai em ctx.paths.root.
  assert.equal(nodePath.resolve(mainWorktreePath(ctx)), nodePath.resolve(root));
  assert.equal(nodePath.resolve(worktreesRoot(ctx)), nodePath.resolve(nodePath.join(root, 'worktrees')));
});

// ─── TG-02 / RAD-007: sessão claude-code via reconcileGc (integração real) ───

test('RAD-007: worktree em .claude/worktrees/ (branch worktree-*) -> claude-session no reconcileGc', () => {
  const root = repoOnMaster('rad-claude-session-');
  const ctx = makeCtx({ root });

  const claudeRoot = claudeWorktreesRoot(ctx);
  fsSync.mkdirSync(claudeRoot, { recursive: true });
  git(['worktree', 'add', '-q', '-b', 'worktree-sess', nodePath.join(claudeRoot, 'sess'), 'master'], { cwd: root });

  const { items } = reconcileGc(ctx);
  const sess = items.find((i) => i.name === 'sess');
  assert.ok(sess, 'sessão claude deve aparecer no GC');
  assert.equal(sess.kind, KIND.CLAUDE_SESSION);
  assert.equal(sess.root, 'claude');
});

// ─── TG-03 / RAD-001, RAD-006: listSessions (fonte única) ────────────────────

test('RAD-001: listSessions une agente prismanage + sessão claude-code com source/id', () => {
  const root = repoOnMaster('rad-listsessions-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'alive');
  addClaudeSession(ctx, root, 'featx', 'worktree-featx');

  const sessions = listSessions(ctx);
  const byId = new Map(sessions.map((s) => [s.id, s]));

  const ag = byId.get('agent/alive');
  assert.ok(ag, 'agente prismanage presente');
  assert.equal(ag.source, 'prismanage');
  assert.equal(ag.name, 'alive');

  const cl = byId.get('claude/featx');
  assert.ok(cl, 'sessão claude presente');
  assert.equal(cl.source, 'claude-code');
  assert.equal(cl.name, 'featx'); // branch worktree-featx → nome featx
  assert.equal(cl.branch, 'worktree-featx');
});

test('RAD-001: colisão de nome agent/x vs claude/x → dois ids distintos', () => {
  const root = repoOnMaster('rad-collision-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'x');
  addClaudeSession(ctx, root, 'x', 'worktree-x');

  const ids = listSessions(ctx).map((s) => s.id).sort();
  assert.ok(ids.includes('agent/x'));
  assert.ok(ids.includes('claude/x'));
  assert.equal(new Set(ids).size, ids.length, 'ids únicos');
});

test('RAD-006: sessão claude detached (branch null) entra sem lançar; agentFiles só não-commitados', () => {
  const root = repoOnMaster('rad-detached-');
  const ctx = makeCtx({ root });
  const claudeRoot = claudeWorktreesRoot(ctx);
  fsSync.mkdirSync(claudeRoot, { recursive: true });
  // worktree detached (sem branch)
  const sessPath = nodePath.join(claudeRoot, 'det');
  git(['worktree', 'add', '-q', '--detach', sessPath, 'master'], { cwd: root });
  // um arquivo não-commitado na sessão
  fsSync.writeFileSync(nodePath.join(sessPath, 'touched.txt'), 'x', 'utf8');

  const sessions = listSessions(ctx);
  const det = sessions.find((s) => s.source === 'claude-code');
  assert.ok(det, 'sessão detached presente');
  assert.equal(det.branch, null);

  // agentFiles não deve lançar (branch null) e deve captar o não-commitado.
  const files = agentFiles(ctx, det);
  assert.ok(files.includes('touched.txt'), 'capta arquivo não-commitado da sessão');
});

test('RAD-004: detectOverlaps cruza agente prismanage e sessão claude tocando o mesmo arquivo', () => {
  const root = repoOnMaster('rad-overlap-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'a');
  addClaudeSession(ctx, root, 'b', 'worktree-b');

  // ambos tocam shared.txt (não-commitado nas duas worktrees)
  fsSync.writeFileSync(nodePath.join(worktreePath(ctx, 'a'), 'shared.txt'), 'from-a', 'utf8');
  fsSync.writeFileSync(nodePath.join(claudeWorktreesRoot(ctx), 'b', 'shared.txt'), 'from-b', 'utf8');

  const overlaps = detectOverlaps(ctx, listSessions(ctx));
  const shared = overlaps.find((o) => o.file === 'shared.txt');
  assert.ok(shared, 'shared.txt deve aparecer em overlaps');
  assert.equal(shared.agents.length, 2, 'dois participantes');
  assert.ok(shared.agents.includes('a') && shared.agents.includes('b'));
});

test('detectOverlaps: colisão de nome (agent/x + claude/x) desambigua por id no label', () => {
  const root = repoOnMaster('rad-overlap-collision-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'x');
  addClaudeSession(ctx, root, 'x', 'worktree-x');
  // ambos tocam o mesmo arquivo
  fsSync.writeFileSync(nodePath.join(worktreePath(ctx, 'x'), 'c.txt'), 'a', 'utf8');
  fsSync.writeFileSync(nodePath.join(claudeWorktreesRoot(ctx), 'x', 'c.txt'), 'b', 'utf8');

  const overlaps = detectOverlaps(ctx, listSessions(ctx));
  const shared = overlaps.find((o) => o.file === 'c.txt');
  assert.ok(shared, 'c.txt deve colidir');
  // labels desambiguados por id (não ['x','x'])
  assert.deepEqual(shared.agents, ['agent/x', 'claude/x']);
});

// ─── TG-04 / RAD-003: check list mostra sessão claude; prune não a remove ────

test('RAD-003: check list lista sessão claude-code no array agents (tag), não como debris', async () => {
  const root = repoOnMaster('rad-list-claude-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'alive');
  addClaudeSession(ctx, root, 'sess', 'worktree-sess');

  const r = await listCmd.run(ctx);
  assert.equal(r.ok, true);
  // duas sessões no array agents: o agente prismanage + a sessão claude.
  const claudeEntry = r.agents.find((a) => a.source === 'claude-code');
  assert.ok(claudeEntry, 'sessão claude deve estar em agents');
  assert.equal(claudeEntry.id, 'claude/sess');
  // NÃO deve aparecer como debris/limpeza no gc.
  assert.equal(r.gc.summary[KIND.CLAUDE_SESSION], 1);
  assert.ok(!/item\(ns\) de limpeza/.test(r.message), 'sessão claude não é item de limpeza');
  // contrato do hook: message preserva a substring 'agente(s) ativo'.
  assert.match(r.message, /agente\(s\) ativo/);
});

test('RAD-007: sync prune não remove sessão claude-code (intocada, nem em warnings)', async () => {
  const root = repoOnMaster('rad-prune-claude-');
  const ctx = makeCtx({ root });
  const sessPath = addClaudeSession(ctx, root, 'sess', 'worktree-sess');

  const r = await prune.run(ctx);
  assert.equal(r.ok, true);
  assert.ok(fsSync.existsSync(sessPath), 'worktree da sessão claude deve sobreviver ao prune');
  assert.equal(r.removed.some((x) => x.includes('sess')), false, 'não consta como removida');
  assert.equal(r.warnings.some((w) => w.name === 'sess'), false, 'não consta como aviso de limpeza');
});

// ─── TG-05 / RAD-004, RAD-005: check status (radar + resolução de alvo) ───────

test('RAD-004: check status acusa colisão entre agente prismanage e sessão claude (integração e2e)', async () => {
  const root = repoOnMaster('rad-status-overlap-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'a');
  addClaudeSession(ctx, root, 'b', 'worktree-b');
  fsSync.writeFileSync(nodePath.join(worktreePath(ctx, 'a'), 'shared.txt'), 'from-a', 'utf8');
  fsSync.writeFileSync(nodePath.join(claudeWorktreesRoot(ctx), 'b', 'shared.txt'), 'from-b', 'utf8');

  const r = await statusCmd.run(ctx);
  assert.equal(r.ok, true);
  const shared = r.overlaps.find((o) => o.file === 'shared.txt');
  assert.ok(shared, 'colisão prismanage×claude deve aparecer');
  assert.equal(shared.agents.length, 2);
});

test('RAD-005: check status resolve alvo por id qualificado (agent/x e claude/x)', async () => {
  const root = repoOnMaster('rad-status-id-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'x');
  addClaudeSession(ctx, root, 'x', 'worktree-x');

  const byAgent = await statusCmd.run(makeCtx({ root, positional: ['agent/x'] }));
  assert.equal(byAgent.ok, true);
  assert.equal(byAgent.id, 'agent/x');

  const byClaude = await statusCmd.run(makeCtx({ root, positional: ['claude/x'] }));
  assert.equal(byClaude.ok, true);
  assert.equal(byClaude.id, 'claude/x');
});

test('RAD-005: nome ambíguo entre sources -> ok:false com candidatos no fix_hint', async () => {
  const root = repoOnMaster('rad-status-ambig-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'x');
  addClaudeSession(ctx, root, 'x', 'worktree-x');

  const r = await statusCmd.run(makeCtx({ root, positional: ['x'] }));
  assert.equal(r.ok, false);
  assert.match(r.message, /ambíguo/i);
  assert.match(r.fix_hint, /agent\/x/);
  assert.match(r.fix_hint, /claude\/x/);
});

test('RAD-005: nome único resolve sem ambiguidade', async () => {
  const root = repoOnMaster('rad-status-uniq-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'solo');

  const r = await statusCmd.run(makeCtx({ root, positional: ['solo'] }));
  assert.equal(r.ok, true);
  assert.equal(r.id, 'agent/solo');
});

// ─── TG-06 / RAD-009: check session expõe sessions:{prismanage,claude} ───────

test('RAD-009: check session inclui resumo sessions por source (caminho ok)', async () => {
  const root = repoOnMaster('rad-session-summary-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'a');
  addClaudeSession(ctx, root, 'b', 'worktree-b');

  const r = await sessionCmd.run(makeCtx({ root, flags: { fast: true } }));
  assert.ok(r.sessions, 'payload deve conter sessions');
  assert.equal(r.sessions.prismanage, 1);
  assert.equal(r.sessions.claude, 1);
});

test('RAD-009: check session em não-repo degrada com sessions zerado (nunca lança)', async () => {
  const root = tmpDir('rad-session-nogit-');
  const r = await sessionCmd.run(makeCtx({ root, flags: { fast: true } }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.sessions, { prismanage: 0, claude: 0 });
});

// ─── TG-07 / RAD-010: sync remove recusa sessão claude-code ──────────────────

test('RAD-010: sync remove recusa sessão claude-code sem tocar worktree/branch', async () => {
  const root = repoOnMaster('rad-remove-claude-');
  const ctx = makeCtx({ root });
  const sessPath = addClaudeSession(ctx, root, 'sess', 'worktree-sess');

  const r = await removeCmd.run(makeCtx({ root, positional: ['sess'] }));
  assert.equal(r.ok, false);
  assert.match(r.message, /Claude Code/);
  assert.match(r.fix_hint, /git worktree remove/);
  // worktree e branch intactos.
  assert.ok(fsSync.existsSync(sessPath), 'worktree da sessão claude não pode ser removida');
  const branches = git(['branch', '--list', 'worktree-sess'], { cwd: root }).stdout;
  assert.match(branches, /worktree-sess/);
});

test('RAD-010: sync remove segue removendo agente prismanage normal', async () => {
  const root = repoOnMaster('rad-remove-agent-');
  const ctx = makeCtx({ root });
  addAgent(ctx, root, 'gone');

  const r = await removeCmd.run(makeCtx({ root, positional: ['gone'] }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.message, /descartado/);
});

// ─── Degradação sob lock indisponível (review c1, issue #254) ───────────────
// registrySet/registryDelete são void e best-effort por design (a fonte da
// verdade de existência de um agente é a git worktree, não o registry) — um
// erro do withFileLock (aqui: lock cujo diretório pai não existe -> ENOENT
// imediato, sem precisar esperar timeout) deve virar warn silencioso, nunca
// uma exceção não mapeada que quebraria `agent sync start/finish`.

test('registrySet(): erro do withFileLock (dir do registry ausente) degrada com warn, nunca lança', () => {
  const root = tmpDir('reg-set-degrade-');
  // Sem git init: mainWorktreePath cai em ctx.paths.root; worktreesRoot()
  // (root/worktrees) nunca foi criado -> lock ENOENT imediato (sem timeout).
  const warnings = [];
  const ctx = makeCtx({ root });
  ctx.log = { ...noopLog, warn: (m) => warnings.push(m) };

  registrySet(ctx, 'x', { path: 'whatever' });

  assert.equal(fsSync.existsSync(worktreesRoot(ctx)), false, 'precondição: dir do registry não deve existir');
  assert.equal(warnings.length, 1, 'deve logar 1 warn em vez de lançar');
  assert.match(warnings[0], /registrySet.*lock indisponível/);
});

test('registryDelete(): erro do withFileLock (dir do registry ausente) degrada com warn, nunca lança', () => {
  const root = tmpDir('reg-del-degrade-');
  const warnings = [];
  const ctx = makeCtx({ root });
  ctx.log = { ...noopLog, warn: (m) => warnings.push(m) };

  registryDelete(ctx, 'x');

  assert.equal(warnings.length, 1, 'deve logar 1 warn em vez de lançar');
  assert.match(warnings[0], /registryDelete.*lock indisponível/);
});

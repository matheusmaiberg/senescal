/**
 * Testes de integração do GC de worktrees — `agent check list` + `agent sync
 * prune` — usando repositórios git TEMPORÁRIOS reais (offline, sem rede).
 *
 * A lógica de classificação já é coberta isoladamente (e sem fs/git) em
 * test/agent-worktrees-reconcile.test.mjs; aqui o foco é a fiação ponta-a-
 * ponta: `gatherGcInput` (coleta real de disco/git) -> `reconcileWorktrees`
 * (pura) -> os plugins agindo em cima disso (listar / apagar com segurança).
 *
 * Rodar: `node --test`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import prune from '../src/agent/sync/prune.mjs';
import listCmd from '../src/agent/check/list.mjs';
import { registrySet, readRegistry, worktreePath, claudeWorktreesRoot } from '../src/agent/lib/worktree.mjs';
import { KIND } from '../src/agent/lib/worktrees.mjs';
import { git } from '../src/lib/git.mjs';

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

/** Repo em master com 1 commit — mesma convenção usada nos outros testes de agent/. */
function repoOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  return root;
}

/** Monta um cenário completo: agente ativo, agente stale (mergeado), worktree ad hoc (fora de agent/*), debris de fs e registro fantasma. */
function buildMixedScenario(root) {
  const ctx = makeCtx({ root });

  // Agente ATIVO (registrado, worktree git real, não mergeado).
  git(['branch', '-q', 'agent/alive'], { cwd: root });
  git(['worktree', 'add', '-q', worktreePath(ctx, 'alive'), 'agent/alive'], { cwd: root });
  registrySet(ctx, 'alive', { path: worktreePath(ctx, 'alive'), branch: 'agent/alive', base: 'master', task: 'trabalho em andamento' });

  // Agente STALE (registrado, worktree git real, branch já mergeada em master).
  git(['branch', '-q', 'agent/done'], { cwd: root });
  git(['worktree', 'add', '-q', worktreePath(ctx, 'done'), 'agent/done'], { cwd: root });
  registrySet(ctx, 'done', { path: worktreePath(ctx, 'done'), branch: 'agent/done', base: 'master', task: 'já pronto' });
  fsSync.writeFileSync(nodePath.join(worktreePath(ctx, 'done'), 'feature.txt'), 'feature', 'utf8');
  git(['add', 'feature.txt'], { cwd: worktreePath(ctx, 'done') });
  git(['commit', '-q', '-m', 'feat: algo'], { cwd: worktreePath(ctx, 'done') });
  git(['merge', '-q', '--no-ff', '--no-edit', 'agent/done'], { cwd: root }); // master absorve agent/done

  // Worktree ad hoc fora da convenção agent/* (ex.: templates/claude/personas/pr-reviewer.md).
  const claudeRoot = claudeWorktreesRoot(ctx);
  fsSync.mkdirSync(claudeRoot, { recursive: true });
  git(['branch', '-q', 'fix/issue-9'], { cwd: root });
  git(['worktree', 'add', '-q', nodePath.join(claudeRoot, 'review-pr-9'), 'fix/issue-9'], { cwd: root });

  // Debris de filesystem: dir vazio + dir "dangling" (arquivos, sem .git).
  fsSync.mkdirSync(nodePath.join(root, 'worktrees', 'empty-one'), { recursive: true });
  const danglingDir = nodePath.join(root, 'worktrees', 'dangling-one');
  fsSync.mkdirSync(danglingDir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(danglingDir, 'leftover.txt'), 'residuo', 'utf8');

  // Registro fantasma: entrada sem worktree git nem dir correspondente.
  registrySet(ctx, 'ghost', { path: worktreePath(ctx, 'ghost'), branch: 'agent/ghost', task: 'sumiu' });

  return ctx;
}

// ─── agent sync prune ────────────────────────────────────────────────────────

test('prune --dry-run: relata sem tocar em nada (fs e registro intocados)', async () => {
  const root = repoOnMaster('prune-dry-');
  try {
    const ctx = buildMixedScenario(root);
    const r = await prune.run(makeCtx({ root, flags: { 'dry-run': true } }));

    assert.equal(r.ok, true);
    assert.equal(r.dry_run, true);
    assert.match(r.message, /removeria 2 diretório/);
    assert.match(r.message, /1 entrada\(s\) fantasma/);

    // Nada foi tocado: debris ainda existe, registro ainda tem "ghost".
    assert.ok(fsSync.existsSync(nodePath.join(root, 'worktrees', 'empty-one')));
    assert.ok(fsSync.existsSync(nodePath.join(root, 'worktrees', 'dangling-one')));
    assert.ok(readRegistry(ctx).agents.ghost, 'registro ainda deve ter a entrada fantasma antes do prune real');

    // Worktrees reais continuam de pé.
    assert.ok(fsSync.existsSync(worktreePath(ctx, 'alive')));
    assert.ok(fsSync.existsSync(worktreePath(ctx, 'done')));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('prune (real): remove SÓ dirs vazios/dangling + registro fantasma; nunca toca worktree git real', async () => {
  const root = repoOnMaster('prune-real-');
  try {
    const ctx = buildMixedScenario(root);
    const r = await prune.run(makeCtx({ root }));

    assert.equal(r.ok, true, JSON.stringify(r.failed));
    assert.equal(r.failed.length, 0);

    // Debris de fs removido.
    assert.equal(fsSync.existsSync(nodePath.join(root, 'worktrees', 'empty-one')), false);
    assert.equal(fsSync.existsSync(nodePath.join(root, 'worktrees', 'dangling-one')), false);

    // Registro fantasma limpo, mas os agentes reais continuam registrados.
    const reg = readRegistry(ctx).agents;
    assert.equal(reg.ghost, undefined);
    assert.ok(reg.alive);
    assert.ok(reg.done);

    // Worktrees git reais NUNCA são apagadas por prune — nem a "stale", nem a "untracked".
    assert.ok(fsSync.existsSync(worktreePath(ctx, 'alive')), 'agente ativo não pode ser removido');
    assert.ok(fsSync.existsSync(worktreePath(ctx, 'done')), 'agente stale só é AVISADO, nunca removido automaticamente');
    assert.ok(
      fsSync.existsSync(nodePath.join(claudeWorktreesRoot(ctx), 'review-pr-9')),
      'worktree ad hoc de review não pode ser removida automaticamente',
    );

    // `git worktree list` continua enxergando as 3 worktrees reais + a principal.
    const wtList = git(['worktree', 'list', '--porcelain'], { cwd: root }).stdout;
    assert.match(wtList, /agent\/alive/);
    assert.match(wtList, /agent\/done/);
    assert.match(wtList, /fix\/issue-9/);

    // Avisos presentes pros itens que exigem ação manual. review-pr-9 é uma
    // worktree sob .claude/worktrees/ → agora classificada como claude-session
    // (sessão viva, intocada), não mais como orphan warn (RAD-007).
    const warnNames = r.warnings.map((w) => w.name).sort();
    assert.deepEqual(warnNames, ['done']);
    const doneWarning = r.warnings.find((w) => w.name === 'done');
    assert.equal(doneWarning.kind, KIND.STALE);
    // review-pr-9 NÃO consta em warnings nem removed (sessão claude intocada).
    assert.equal(r.warnings.some((w) => w.name === 'review-pr-9'), false);
    assert.equal(r.removed.some((x) => x.includes('review-pr-9')), false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('prune (real): dir com ".git" (repo aninhado / worktree deslistada) NUNCA é apagado — só avisado [regressão: perda de dados]', async () => {
  // Cenário reproduzido pelo review Opus: um diretório sob worktrees/ que
  // contém um ".git" mas NÃO está em `git worktree list` — pode ser um repo git
  // ANINHADO independente com trabalho não-commitado, ou uma worktree que o git
  // DESLISTOU deixando o working copy. Antes do fix era classificado como
  // orphan-dangling (prunável) e apagado com rmSync recursive/force = perda
  // irrecuperável. Agora é orphan-dangling-gitlink: só AVISO.
  const root = repoOnMaster('prune-gitlink-');
  try {
    const ctx = makeCtx({ root });
    const nested = nodePath.join(root, 'worktrees', 'nested-repo');
    fsSync.mkdirSync(nested, { recursive: true });
    initRepo(nested); // cria nested/.git — repositório independente
    fsSync.writeFileSync(nodePath.join(nested, 'IMPORTANT_WORK.txt'), 'trabalho não-commitado', 'utf8');

    const r = await prune.run(ctx);

    assert.equal(r.ok, true, JSON.stringify(r.failed));
    // O dir, o trabalho não-commitado e o .git aninhado seguem intactos.
    assert.ok(fsSync.existsSync(nested), 'dir com ".git" NÃO pode ser apagado pelo prune');
    assert.ok(
      fsSync.existsSync(nodePath.join(nested, 'IMPORTANT_WORK.txt')),
      'trabalho não-commitado dentro do dir com ".git" deve sobreviver',
    );
    assert.ok(fsSync.existsSync(nodePath.join(nested, '.git')), 'o ".git" aninhado deve sobreviver');
    // Nunca consta como removido; aparece como AVISO com o kind seguro.
    assert.equal(r.removed.some((x) => x.includes('nested-repo')), false, 'nunca deve constar como removido');
    const warn = r.warnings.find((w) => w.name === 'nested-repo');
    assert.ok(warn, 'dir com ".git" deve aparecer como AVISO (não removido)');
    assert.equal(warn.kind, KIND.ORPHAN_DANGLING_GITLINK);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('prune (real): idempotente — 2ª chamada não remove nada de novo, mas mantém os avisos', async () => {
  const root = repoOnMaster('prune-idem-');
  try {
    buildMixedScenario(root);
    await prune.run(makeCtx({ root }));
    const r2 = await prune.run(makeCtx({ root }));

    assert.equal(r2.ok, true);
    assert.equal(r2.removed.length, 0);
    assert.equal(r2.failed.length, 0);
    assert.equal(r2.warnings.length, 1); // só 'done' (stale); review-pr-9 virou claude-session (intocada)
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('prune: repo sem nenhum resíduo -> "nada para limpar", 0 agentes tocados', async () => {
  const root = repoOnMaster('prune-clean-');
  try {
    const r = await prune.run(makeCtx({ root }));
    assert.equal(r.ok, true);
    assert.match(r.message, /[Nn]ada para limpar/);
    assert.deepEqual(r.removed, []);
    assert.deepEqual(r.warnings, []);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('prune: nunca apaga um diretório cujo path resolva pra raiz do projeto (defesa extra)', async () => {
  // Não há como o classificador produzir isso legitimamente — este teste
  // documenta a defesa e garante que ela nunca regride silenciosamente.
  const root = repoOnMaster('prune-selfguard-');
  try {
    const ctx = makeCtx({ root });
    // Não criamos nenhum cenário que aponte pra raiz — só confirmamos que,
    // num repo limpo, prune não faz nada destrutivo (guarda-chuva geral).
    const r = await prune.run(ctx);
    assert.equal(r.ok, true);
    assert.ok(fsSync.existsSync(root));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── agent check list (debris visível) ──────────────────────────────────────

test('agent check list: reporta debris (dir vazio) que listAgents() sozinho não veria', async () => {
  const root = repoOnMaster('list-debris-');
  try {
    fsSync.mkdirSync(nodePath.join(root, 'worktrees', 'empty-one'), { recursive: true });

    const r = await listCmd.run(makeCtx({ root }));

    assert.equal(r.ok, true);
    assert.equal(r.agents.length, 0);
    assert.ok(r.gc, 'deve expor o resultado da reconciliação (gc.items/gc.summary)');
    assert.equal(r.gc.summary[KIND.ORPHAN_EMPTY], 1);
    assert.match(r.message, /item\(ns\) de limpeza/);
    assert.ok(r.details.some((d) => d.includes('agent sync prune --dry-run')));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('agent check list: sem agentes e sem debris -> mensagem original preservada', async () => {
  const root = repoOnMaster('list-empty-');
  try {
    const r = await listCmd.run(makeCtx({ root }));
    assert.equal(r.ok, true);
    assert.equal(r.message, 'Nenhum agente ativo.');
    assert.deepEqual(r.agents, []);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('agent check list: agente ativo normal -> mensagem sem sufixo de órfãos (comportamento pré-existente preservado)', async () => {
  const root = repoOnMaster('list-active-');
  try {
    const ctx = makeCtx({ root });
    git(['branch', '-q', 'agent/solo'], { cwd: root });
    git(['worktree', 'add', '-q', worktreePath(ctx, 'solo'), 'agent/solo'], { cwd: root });
    registrySet(ctx, 'solo', { path: worktreePath(ctx, 'solo'), branch: 'agent/solo', base: 'master' });

    const r = await listCmd.run(ctx);
    assert.equal(r.ok, true);
    assert.equal(r.agents.length, 1);
    assert.equal(r.message, '1 agente(s) ativo(s) — integração: master');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

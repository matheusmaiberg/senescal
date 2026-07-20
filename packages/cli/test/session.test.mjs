/**
 * Testes do guardrail anti-colisao de multiplas sessoes.
 * Rodar: `npm test` em scripts/  (ou: node --test)
 *
 * Tudo deterministico e offline: monta repos git temporarios e nunca toca a rede.
 * O caminho de `behindCount({ fetch: true })` (rede) e coberto manualmente.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { isDirty, behindCount } from '../src/lib/git.mjs';
import sessionCheck from '../src/agent/check/session.mjs';
import { git } from '../src/lib/git.mjs';

const SCRIPTS_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');

const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

/** Inicializa um repo git com identidade local (sem assinar, sem hooks). */
function initRepo(dir) {
  git(['init', '-q'], { cwd: dir });
  git(['config', 'user.email', 'test@example.com'], { cwd: dir });
  git(['config', 'user.name', 'Test'], { cwd: dir });
  git(['config', 'commit.gpgsign', 'false'], { cwd: dir });
  git(['config', 'core.autocrlf', 'false'], { cwd: dir });
}

function makeCtx({ root, flags = {}, positional = [], config = {} }) {
  return {
    log: noopLog,
    paths: { root, scripts: SCRIPTS_DIR },
    config,
    args: { positional, flags, dryRun: flags['dry-run'] === true },
  };
}

// ─── isDirty ────────────────────────────────────────────────────────────────

test('isDirty: repo recem-commitado nao esta sujo', () => {
  const root = tmpDir('session-clean-');
  try {
    initRepo(root);
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'init'], { cwd: root });

    const d = isDirty(root);
    assert.equal(d.dirty, false);
    assert.equal(d.count, 0);
    assert.equal(d.staged, 0);
    assert.equal(d.modified, 0);
    assert.equal(d.untracked, 0);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('isDirty: arquivo nao-rastreado conta como untracked', () => {
  const root = tmpDir('session-untracked-');
  try {
    initRepo(root);
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'init'], { cwd: root });

    fsSync.writeFileSync(nodePath.join(root, 'novo.txt'), 'untracked', 'utf8');
    const d = isDirty(root);
    assert.equal(d.dirty, true);
    assert.equal(d.count, 1);
    assert.equal(d.untracked, 1);
    assert.equal(d.staged, 0);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('isDirty: distingue staged de modified', () => {
  const root = tmpDir('session-staged-');
  try {
    initRepo(root);
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'v1', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'init'], { cwd: root });

    // staged: arquivo novo adicionado ao index
    fsSync.writeFileSync(nodePath.join(root, 'b.txt'), 'new', 'utf8');
    git(['add', 'b.txt'], { cwd: root });
    // modified (nao-staged): muda a.txt sem add
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'v2', 'utf8');

    const d = isDirty(root);
    assert.equal(d.dirty, true);
    assert.equal(d.staged, 1);   // b.txt no index
    assert.equal(d.modified, 1); // a.txt mudado no working tree
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('isDirty: ignoreEol nao conta diff so-de-CRLF como sujo', () => {
  const root = tmpDir('session-eol-');
  try {
    initRepo(root);
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'l1\nl2\nl3\n', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'init'], { cwd: root });
    // reescreve so mudando EOL (LF -> CRLF); conteudo real identico
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'l1\r\nl2\r\nl3\r\n', 'utf8');

    assert.equal(isDirty(root).dirty, true);                       // strict ve modificado
    assert.equal(isDirty(root, { ignoreEol: true }).dirty, false); // EOL-only ignorado
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('isDirty: ignoreEol ainda ve conteudo real (e untracked)', () => {
  const root = tmpDir('session-eol-real-');
  try {
    initRepo(root);
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'l1\n', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'init'], { cwd: root });
    // mudanca de CONTEUDO real
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'l1-mudou\n', 'utf8');
    assert.equal(isDirty(root, { ignoreEol: true }).dirty, true);
    // untracked sempre conta, mesmo com ignoreEol
    fsSync.writeFileSync(nodePath.join(root, 'novo.txt'), 'x', 'utf8');
    assert.equal(isDirty(root, { ignoreEol: true }).dirty, true);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── behindCount ──────────────────────────────────────────────────────────────

test('behindCount: ref desconhecido (sem rede) retorna 0', () => {
  const root = tmpDir('session-behind-');
  try {
    initRepo(root);
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'init'], { cwd: root });

    // Nao ha remote-tracking origin/master -> allowFail -> 0, sem rede.
    const n = behindCount('master', { cwd: root, fetch: false });
    assert.equal(n, 0);
    // O caminho fetch:true (rede) e validado manualmente; nao testado offline.
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── plugin smoke ─────────────────────────────────────────────────────────────

test('session run(): worktree principal numa feature branch limpa -> ok:true', async () => {
  const root = tmpDir('session-plugin-');
  try {
    initRepo(root);
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'init'], { cwd: root });
    // Sai da branch protegida (master/main) para uma feature branch.
    git(['checkout', '-q', '-b', 'feat-x'], { cwd: root });

    // --fast: sem fetch (offline-safe). Sem origin -> behind=0.
    const ctx = makeCtx({ root, flags: { fast: true } });
    const r = await sessionCheck.run(ctx);

    assert.equal(r.ok, true);
    assert.ok(Array.isArray(r.details));
    assert.ok(Array.isArray(r.open_questions));
    assert.match(r.message, /[Ss]em risco/);
    // signals machine-readable: hooks decidem sem parsear `details`.
    assert.equal(typeof r.signals, 'object');
    assert.equal(typeof r.signals.dirty, 'boolean');
    assert.equal(typeof r.signals.isMain, 'boolean');
    assert.equal(r.signals.dirty, false); // repo recem-commitado
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('session run(): branch protegida no dir principal -> risco (ok:false)', async () => {
  const root = tmpDir('session-protected-');
  try {
    initRepo(root);
    // Garante que a branch inicial seja "master" (protegida).
    git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'init'], { cwd: root });

    const ctx = makeCtx({ root, flags: { fast: true } });
    const r = await sessionCheck.run(ctx);

    assert.equal(r.ok, false);
    assert.match(r.message, /colis/i);
    // Modelo master-fixo: master attached + árvore limpa → recomenda detachar
    // o dir principal (liberar o ref), não criar worktree.
    assert.match(r.fix_hint, /detach/);
    // signals presentes tambem no branch de risco.
    assert.equal(typeof r.signals, 'object');
    assert.equal(typeof r.signals.dirty, 'boolean');
    assert.equal(typeof r.signals.isMain, 'boolean');
    assert.equal(r.signals.onProtected, true); // branch master = protegida
    assert.equal(r.signals.detached, false); // attached, não detached
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('session run(): dir principal sujo -> fix_hint manda p/ worktree isolada (prioridade sobre detach)', async () => {
  const root = tmpDir('session-dirty-fixhint-');
  try {
    initRepo(root);
    git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
    git(['add', 'a.txt'], { cwd: root });
    git(['commit', '-q', '-m', 'init'], { cwd: root });
    // Suja a árvore: o sinal "dirty" deve vencer o "onProtected".
    fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'dirty', 'utf8');

    const ctx = makeCtx({ root, flags: { fast: true } });
    const r = await sessionCheck.run(ctx);

    assert.equal(r.ok, false);
    assert.equal(r.signals.dirty, true);
    assert.match(r.fix_hint, /worktree isolada/);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('session run(): nao e repo git -> degrada gracioso (ok:true)', async () => {
  const root = tmpDir('session-nogit-');
  try {
    const ctx = makeCtx({ root, flags: { fast: true } });
    const r = await sessionCheck.run(ctx);
    assert.equal(r.ok, true);
    assert.match(r.message, /repositorio git/i);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

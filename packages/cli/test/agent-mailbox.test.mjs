/**
 * test/agent-mailbox.test.mjs — agent/lib/mailbox.mjs (TG-01, issue #173)
 *
 * Cobre: factory (cria se faltar, idempotente), append simples sem lock,
 * formato `timestamp | de | tipo | conteúdo`, leitura/parsing tolerante, e
 * a âncora na worktree PRINCIPAL (um mailbox criado enquanto "dentro" de uma
 * worktree vinculada deve aparecer na principal — mesmo racional de RAD-002
 * em test/agent-sessions.test.mjs).
 *
 * Usa repositórios git TEMPORÁRIOS reais (offline).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  validateSpokeName,
  mailboxDir,
  mailboxPath,
  ensureMailbox,
  appendMessage,
  readMailbox,
  lastActivity,
  listMailboxes,
} from '../src/agent/lib/mailbox.mjs';
import { worktreePath, registrySet } from '../src/agent/lib/worktree.mjs';
import { git } from '../src/lib/git.mjs';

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

function repoOnMaster(prefix) {
  const root = tmpDir(prefix);
  initRepo(root);
  git(['checkout', '-q', '-b', 'master'], { cwd: root, allowFail: true });
  fsSync.writeFileSync(nodePath.join(root, 'a.txt'), 'hello', 'utf8');
  git(['add', 'a.txt'], { cwd: root });
  git(['commit', '-q', '-m', 'init'], { cwd: root });
  return root;
}

function makeCtx({ root, config = {} }) {
  return { log: noopLog, paths: { root }, config, args: { positional: [], flags: {}, dryRun: false } };
}

// ─── validateSpokeName ───────────────────────────────────────────────────────

test('validateSpokeName: vazio -> mensagem de erro', () => {
  assert.ok(validateSpokeName(''));
  assert.ok(validateSpokeName(undefined));
});

test('validateSpokeName: maiúscula/espaço/underscore -> inválido', () => {
  assert.ok(validateSpokeName('PR-Reviewer'));
  assert.ok(validateSpokeName('pr reviewer'));
  assert.ok(validateSpokeName('pr_reviewer'));
});

test('validateSpokeName: kebab-case minúsculo -> válido (null)', () => {
  assert.equal(validateSpokeName('pr-reviewer'), null);
  assert.equal(validateSpokeName('implementor'), null);
  assert.equal(validateSpokeName('spec-planner2'), null);
});

// ─── ensureMailbox (factory) ────────────────────────────────────────────────

test('ensureMailbox: cria o diretório + arquivo vazio quando não existem', () => {
  const root = repoOnMaster('mailbox-factory-');
  try {
    const ctx = makeCtx({ root });
    const file = ensureMailbox(ctx, 'implementor');
    assert.equal(nodePath.resolve(file), nodePath.resolve(mailboxPath(ctx, 'implementor')));
    assert.ok(fsSync.existsSync(file));
    assert.equal(fsSync.readFileSync(file, 'utf-8'), '');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('ensureMailbox: idempotente — chamar de novo não apaga conteúdo existente', () => {
  const root = repoOnMaster('mailbox-idempotent-');
  try {
    const ctx = makeCtx({ root });
    const file = ensureMailbox(ctx, 'implementor');
    fsSync.writeFileSync(file, 'linha existente\n', 'utf-8');
    ensureMailbox(ctx, 'implementor');
    assert.equal(fsSync.readFileSync(file, 'utf-8'), 'linha existente\n');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('ensureMailbox: nome de spoke inválido lança', () => {
  const root = repoOnMaster('mailbox-invalid-name-');
  try {
    const ctx = makeCtx({ root });
    assert.throws(() => ensureMailbox(ctx, 'PR Reviewer'));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── appendMessage / readMailbox ────────────────────────────────────────────

test('appendMessage: formato "timestamp | de | tipo | conteúdo", cria o mailbox se faltar', () => {
  const root = repoOnMaster('mailbox-append-');
  try {
    const ctx = makeCtx({ root });
    appendMessage(ctx, 'implementor', { from: 'orquestrador', type: 'task', content: 'implemente #173' });

    const raw = fsSync.readFileSync(mailboxPath(ctx, 'implementor'), 'utf-8');
    const line = raw.trim();
    const parts = line.split(' | ');
    assert.equal(parts.length, 4);
    assert.ok(!Number.isNaN(Date.parse(parts[0])), 'primeiro campo deve ser timestamp ISO parseável');
    assert.equal(parts[1], 'orquestrador');
    assert.equal(parts[2], 'task');
    assert.equal(parts[3], 'implemente #173');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('appendMessage: "from" ausente lança', () => {
  const root = repoOnMaster('mailbox-missing-from-');
  try {
    const ctx = makeCtx({ root });
    assert.throws(() => appendMessage(ctx, 'implementor', { type: 'task', content: 'x' }));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('appendMessage: "type" ausente lança', () => {
  const root = repoOnMaster('mailbox-missing-type-');
  try {
    const ctx = makeCtx({ root });
    assert.throws(() => appendMessage(ctx, 'implementor', { from: 'x', content: 'y' }));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('appendMessage: newline embutido no conteúdo vira espaço (nunca quebra a linha)', () => {
  const root = repoOnMaster('mailbox-newline-');
  try {
    const ctx = makeCtx({ root });
    appendMessage(ctx, 'implementor', { from: 'a', type: 'task', content: 'linha1\nlinha2' });
    const msgs = readMailbox(ctx, 'implementor');
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].content, 'linha1 linha2');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readMailbox: múltiplas mensagens em ordem cronológica (append-only)', () => {
  const root = repoOnMaster('mailbox-order-');
  try {
    const ctx = makeCtx({ root });
    appendMessage(ctx, 'implementor', { from: 'orquestrador', type: 'task', content: 'primeira' });
    appendMessage(ctx, 'implementor', { from: 'implementor', type: 'ack', content: 'segunda' });
    appendMessage(ctx, 'implementor', { from: 'implementor', type: 'done', content: 'terceira' });

    const msgs = readMailbox(ctx, 'implementor');
    assert.equal(msgs.length, 3);
    assert.deepEqual(msgs.map((m) => m.content), ['primeira', 'segunda', 'terceira']);
    assert.deepEqual(msgs.map((m) => m.type), ['task', 'ack', 'done']);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readMailbox: conteúdo com " | " embutido é rejuntado corretamente', () => {
  const root = repoOnMaster('mailbox-pipe-content-');
  try {
    const ctx = makeCtx({ root });
    appendMessage(ctx, 'implementor', { from: 'a', type: 'task', content: 'campo1 | campo2' });
    const msgs = readMailbox(ctx, 'implementor');
    assert.equal(msgs[0].content, 'campo1 | campo2');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('readMailbox: mailbox inexistente devolve [] (nunca lança)', () => {
  const root = repoOnMaster('mailbox-absent-');
  try {
    const ctx = makeCtx({ root });
    assert.deepEqual(readMailbox(ctx, 'nao-existe'), []);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── lastActivity ───────────────────────────────────────────────────────────

test('lastActivity: null quando mailbox vazio/inexistente', () => {
  const root = repoOnMaster('mailbox-last-activity-empty-');
  try {
    const ctx = makeCtx({ root });
    assert.equal(lastActivity(ctx, 'implementor'), null);
    ensureMailbox(ctx, 'implementor');
    assert.equal(lastActivity(ctx, 'implementor'), null);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('lastActivity: timestamp da última mensagem', () => {
  const root = repoOnMaster('mailbox-last-activity-');
  try {
    const ctx = makeCtx({ root });
    appendMessage(ctx, 'implementor', { from: 'a', type: 'task', content: '1' });
    const line2 = appendMessage(ctx, 'implementor', { from: 'a', type: 'task', content: '2' });
    const expectedTs = line2.split(' | ')[0];
    assert.equal(lastActivity(ctx, 'implementor'), expectedTs);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── listMailboxes ──────────────────────────────────────────────────────────

test('listMailboxes: [] quando diretório não existe', () => {
  const root = repoOnMaster('mailbox-list-absent-');
  try {
    const ctx = makeCtx({ root });
    assert.deepEqual(listMailboxes(ctx), []);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('listMailboxes: lista os spokes criados, ordenados', () => {
  const root = repoOnMaster('mailbox-list-');
  try {
    const ctx = makeCtx({ root });
    ensureMailbox(ctx, 'pr-reviewer');
    ensureMailbox(ctx, 'implementor');
    ensureMailbox(ctx, 'spec-planner');
    assert.deepEqual(listMailboxes(ctx), ['implementor', 'pr-reviewer', 'spec-planner']);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── Âncora na worktree PRINCIPAL (mesmo racional de RAD-002) ──────────────

test('mailboxDir: de dentro de uma worktree vinculada, resolve para a mesma pasta da principal', () => {
  const root = repoOnMaster('mailbox-anchor-');
  try {
    const mainCtx = makeCtx({ root });
    git(['branch', '-q', 'agent/spoke-test'], { cwd: root });
    git(['worktree', 'add', '-q', worktreePath(mainCtx, 'spoke-test'), 'agent/spoke-test'], { cwd: root });
    registrySet(mainCtx, 'spoke-test', { path: worktreePath(mainCtx, 'spoke-test'), branch: 'agent/spoke-test', base: 'master' });

    const linkedCtx = makeCtx({ root: worktreePath(mainCtx, 'spoke-test') });

    assert.equal(nodePath.resolve(mailboxDir(linkedCtx)), nodePath.resolve(mailboxDir(mainCtx)));

    // Mensagem escrita "de dentro" da worktree vinculada deve aparecer no
    // mailbox lido a partir da principal.
    appendMessage(linkedCtx, 'implementor', { from: 'spoke-test', type: 'ack', content: 'oi' });
    const msgs = readMailbox(mainCtx, 'implementor');
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].content, 'oi');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

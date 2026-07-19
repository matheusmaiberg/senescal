/**
 * test/issue-switch.test.mjs — github/lib/issue-switch.mjs (TG-02, issue #175)
 *
 * Cobre a detecção de troca de issue ativa num mesmo "lugar" (worktree corrente
 * = session_key) e o registro da issue ativa no AgentStateStore:
 * - `detectIssueSwitch`: first run silencioso (null), mesma issue silencioso,
 *   troca devolve um AVISO BARULHENTO (string) citando as duas issues e o
 *   comando de checkpoint — nunca bloqueia (AX-005), nunca lança em input
 *   válido; lança só em input inválido (fail-loud consistente).
 * - `detectIssueSwitch` é leitura PURA: não grava no state (o registro é
 *   separado, `recordActiveIssue`, chamado só na execução real — nunca em
 *   --dry-run).
 * - `recordActiveIssue`: grava `active_issue` na entrada da worktree corrente;
 *   aceita número (`175`) e string (`'#175'`) — mesma canonicalização; idempotente.
 *
 * Identidade de sessão = worktree corrente (ctx.paths.root), não um session_id
 * de hook do Claude — mantém multi-provedor zero-Claude (AX-008).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { detectIssueSwitch, recordActiveIssue } from '../src/github/lib/issue-switch.mjs';
import { getAgentState, readState } from '../src/agent/lib/state.mjs';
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

// session_key espelja o helper: path.resolve(ctx.paths.root) lowercased no win32.
function sessionKey(root) {
  const resolved = nodePath.resolve(root);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

// ─── detectIssueSwitch ───────────────────────────────────────────────────────

test('detectIssueSwitch: first run (sem issue ativa registrada) → null (silencioso)', () => {
  const root = repoOnMaster('switch-first-');
  try {
    const ctx = makeCtx({ root });
    assert.equal(detectIssueSwitch(ctx, 175), null);
    // leitura pura — nem chega a criar o state.json
    assert.deepEqual(readState(ctx), { agents: [] });
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detectIssueSwitch: mesma issue já ativa → null (não é troca)', () => {
  const root = repoOnMaster('switch-same-');
  try {
    const ctx = makeCtx({ root });
    recordActiveIssue(ctx, 175);
    assert.equal(detectIssueSwitch(ctx, 175), null);
    assert.equal(detectIssueSwitch(ctx, '175'), null);
    assert.equal(detectIssueSwitch(ctx, '#175'), null);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detectIssueSwitch: troca #173 → #175 devolve aviso BARULHENTO citando ambas + comando de checkpoint', () => {
  const root = repoOnMaster('switch-warn-');
  try {
    const ctx = makeCtx({ root });
    recordActiveIssue(ctx, 173);

    const warning = detectIssueSwitch(ctx, 175);
    assert.ok(warning, 'troca real deve produzir um aviso (não null)');
    assert.match(warning, /#173/, 'aviso cita a issue anterior');
    assert.match(warning, /#175/, 'aviso cita a issue nova');
    assert.match(warning, /agent sync checkpoint 173/, 'aviso sugere o comando de checkpoint da issue anterior');
    assert.match(warning, /\/clear/, 'aviso menciona /clear como mitigação');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detectIssueSwitch: NUNCA lança em input válido — só devolve string|null (AX-005)', () => {
  const root = repoOnMaster('switch-nonthrow-');
  try {
    const ctx = makeCtx({ root });
    recordActiveIssue(ctx, 100);
    // mesmo trocando várias vezes, só devolve string — não há path que lance em input válido
    assert.doesNotThrow(() => detectIssueSwitch(ctx, 200));
    assert.equal(typeof detectIssueSwitch(ctx, 200), 'string');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detectIssueSwitch: lança em issue inválida (fail-loud consistente com o domínio)', () => {
  const root = repoOnMaster('switch-invalid-');
  try {
    const ctx = makeCtx({ root });
    assert.throws(() => detectIssueSwitch(ctx, 'abc'));
    assert.throws(() => detectIssueSwitch(ctx, 0));
    assert.throws(() => recordActiveIssue(ctx, null));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('detectIssueSwitch: leitura PURA — não altera o active_issue do state', () => {
  const root = repoOnMaster('switch-pure-');
  try {
    const ctx = makeCtx({ root });
    recordActiveIssue(ctx, 173);

    const before = getAgentState(ctx, sessionKey(root))?.active_issue;
    detectIssueSwitch(ctx, 175); // detecção não pode gravar
    const after = getAgentState(ctx, sessionKey(root))?.active_issue;

    assert.equal(after, before, 'detect é read-only — active_issue não muda só de detectar');
    assert.equal(after, '#173', 'continua sendo a issue anterior até recordActiveIssue ser chamado');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── recordActiveIssue ───────────────────────────────────────────────────────

test('recordActiveIssue: grava active_issue="#175" na entrada da worktree corrente', () => {
  const root = repoOnMaster('switch-record-');
  try {
    const ctx = makeCtx({ root });
    recordActiveIssue(ctx, 175);
    const entry = getAgentState(ctx, sessionKey(root));
    assert.ok(entry, 'uma entrada deve existir para a worktree corrente');
    assert.equal(entry.active_issue, '#175');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('recordActiveIssue: grava worktree_path no upsert (visível ao resolver — review c1, W2)', () => {
  const root = repoOnMaster('switch-record-wtpath-');
  try {
    const ctx = makeCtx({ root });
    recordActiveIssue(ctx, 175);
    const entry = getAgentState(ctx, sessionKey(root));
    assert.ok(entry.worktree_path, 'worktree_path deve ser gravado (resolver casa metadados por ele)');
    // mesma worktree, módulo o case-fold do win32
    assert.equal(sessionKey(entry.worktree_path), sessionKey(root));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('recordActiveIssue: aceita número (175) e string ("#175") — mesma canonicalização, nunca "##175"', () => {
  const root = repoOnMaster('switch-record-str-');
  try {
    const ctx = makeCtx({ root });
    recordActiveIssue(ctx, '#175'); // input já canônico — não vira "##175"
    const entry = getAgentState(ctx, sessionKey(root));
    assert.equal(entry.active_issue, '#175');
    assert.ok(!entry.active_issue.includes('##'));

    // reescrever com número puro também é a mesma issue canonicalizada
    recordActiveIssue(ctx, 175);
    assert.equal(detectIssueSwitch(ctx, 175), null);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('recordActiveIssue: idempotente — gravar a mesma issue duas vezes mantém 1 entrada', () => {
  const root = repoOnMaster('switch-record-idem-');
  try {
    const ctx = makeCtx({ root });
    recordActiveIssue(ctx, 175);
    recordActiveIssue(ctx, 175);
    assert.equal(readState(ctx).agents.length, 1);
    assert.equal(detectIssueSwitch(ctx, 175), null);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('recordActiveIssue: gravar issue diferente substitui active_issue (não acumula entrada)', () => {
  const root = repoOnMaster('switch-record-replace-');
  try {
    const ctx = makeCtx({ root });
    recordActiveIssue(ctx, 175);
    recordActiveIssue(ctx, 200);
    assert.equal(readState(ctx).agents.length, 1);
    assert.equal(getAgentState(ctx, sessionKey(root)).active_issue, '#200');
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('recordActiveIssue cria o arquivo de state no primeiro write (não na leitura/detecção)', () => {
  const root = repoOnMaster('switch-state-birth-');
  try {
    const ctx = makeCtx({ root });
    // state ainda não existe: detecção não cria
    detectIssueSwitch(ctx, 175);
    assert.deepEqual(readState(ctx), { agents: [] });
    // só o record (execução real) cria o estado
    recordActiveIssue(ctx, 175);
    assert.equal(readState(ctx).agents.length, 1);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

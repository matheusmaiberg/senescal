/**
 * Testes da lógica de permissão de push (pre-push hook).
 * Cobrem a pure function decidePushPermission (lib/permission.cjs) — sem IO.
 *
 * Foco do bug #146: o hook travava o push interno do `sync pr` quando a branch
 * já existia no remote mas ainda não havia PR. Agora, se a branch casa
 * issue-<N> e a issue está OPEN, o push é permitido (PR nasce em seguida).
 * Proteção orphan permanece: branch sem issue-<N> (ou issue fechada) continua
 * bloqueada até existir PR.
 *
 * Rodar: node --test packages/cli/test/pre-push-permission.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { decidePushPermission, issueNumberFromBranch, PROTECTED_BRANCHES } =
  require('../hooks/lib/permission.cjs');

// ─── issueNumberFromBranch ───────────────────────────────────────────────────

test('issueNumberFromBranch: extrai N do padrão issue-<N>', () => {
  assert.equal(issueNumberFromBranch('agent/issue-146'), 146);
  assert.equal(issueNumberFromBranch('feat/issue-42-refactor'), 42);
  assert.equal(issueNumberFromBranch('issue-7'), 7);
  assert.equal(issueNumberFromBranch('bugfix/issue-1337-login'), 1337);
});

test('issueNumberFromBranch: retorna null quando não casa issue-<N>', () => {
  assert.equal(issueNumberFromBranch('feat/random-experiment'), null);
  assert.equal(issueNumberFromBranch('master'), null);
  assert.equal(issueNumberFromBranch('dependabot/npm/lodash-4.17.21'), null);
  assert.equal(issueNumberFromBranch(''), null);
  assert.equal(issueNumberFromBranch(null), null);
  assert.equal(issueNumberFromBranch(undefined), null);
});

// ─── decidePushPermission: deleções ──────────────────────────────────────────

test('decide: deleção (push --delete) sempre permitida', () => {
  for (const branch of ['master', 'feat/x', 'agent/issue-146']) {
    const d = decidePushPermission({
      branch,
      isDeletionOnly: true,
      remoteExists: false,
      openPRs: null,
      hasOpenIssue: false,
    });
    assert.equal(d.allow, true);
    assert.equal(d.reason, 'deletion');
  }
});

// ─── decidePushPermission: branch protegida ─────────────────────────────────

test('decide: branch protegida bloqueia mesmo com PR aberto', () => {
  for (const branch of PROTECTED_BRANCHES) {
    const d = decidePushPermission({
      branch,
      isDeletionOnly: false,
      remoteExists: true,
      openPRs: [{ number: 1, url: 'u', title: 't' }],
      hasOpenIssue: true,
    });
    assert.equal(d.allow, false, `${branch} deve bloquear`);
    assert.equal(d.reason, 'protected');
    assert.match(d.message, /PUSH BLOQUEADO/);
    assert.ok(d.hint && d.hint.length > 0);
  }
});

// ─── decidePushPermission: primeiro push (branch inexistente no remote) ─────

test('decide: primeiro push com issue aberta vinculada → allow (chicken-and-egg)', () => {
  const d = decidePushPermission({
    branch: 'agent/issue-146',
    isDeletionOnly: false,
    remoteExists: false,
    openPRs: null, // não consultado no primeiro push
    hasOpenIssue: true,
  });
  assert.equal(d.allow, true);
  assert.equal(d.reason, 'first-push-issue');
});

test('decide: primeiro push sem issue-<N> → allow com aviso (orphan uma vez)', () => {
  const d = decidePushPermission({
    branch: 'feat/experiment',
    isDeletionOnly: false,
    remoteExists: false,
    openPRs: null,
    hasOpenIssue: false,
  });
  assert.equal(d.allow, true);
  assert.equal(d.reason, 'first-push-orphan');
});

// ─── decidePushPermission: branch no remote com PR aberto ───────────────────

test('decide: branch no remote com PR aberto → allow', () => {
  const d = decidePushPermission({
    branch: 'agent/issue-146',
    isDeletionOnly: false,
    remoteExists: true,
    openPRs: [{ number: 150, url: 'https://x', title: 'PR' }],
    hasOpenIssue: false,
  });
  assert.equal(d.allow, true);
  assert.equal(d.reason, 'pr-open');
});

// ─── decidePushPermission: BUG #146 — branch no remote, sem PR, issue aberta ─

test('FIX #146: branch no remote sem PR + issue aberta vinculada → allow', () => {
  // Este é o cenário do deadlock: sync pr faz git push depois que a branch
  // já está no remote (pós sync push ou execução parcial), mas o PR ainda
  // não foi criado. Antes do fix, BLOQUEIO 2 travava o push.
  const d = decidePushPermission({
    branch: 'agent/issue-146',
    isDeletionOnly: false,
    remoteExists: true,
    openPRs: [], // nenhum PR aberto ainda
    hasOpenIssue: true, // issue #146 OPEN
  });
  assert.equal(d.allow, true);
  assert.equal(d.reason, 'issue-linked-no-pr');
  assert.ok(d.message, 'deve trazer mensagem informativa');
});

test('FIX #146: proteção orphan preserva bloqueio sem issue-<N>', () => {
  // Mesmo cenário (branch no remote, sem PR), mas sem issue vinculada → bloqueia.
  const d = decidePushPermission({
    branch: 'feat/experiment',
    isDeletionOnly: false,
    remoteExists: true,
    openPRs: [],
    hasOpenIssue: false,
  });
  assert.equal(d.allow, false);
  assert.equal(d.reason, 'orphan-no-pr');
  assert.match(d.message, /Nenhum PR aberto/);
});

test('FIX #146: branch no remote sem PR + issue fechada → bloqueia (stale)', () => {
  // branch casa issue-<N> mas hasOpenIssue=false (issue CLOSED) → bloqueia.
  // Não basta o padrão no nome; a issue precisa estar aberta.
  const d = decidePushPermission({
    branch: 'agent/issue-999',
    isDeletionOnly: false,
    remoteExists: true,
    openPRs: [],
    hasOpenIssue: false, // issue 999 já foi fechada
  });
  assert.equal(d.allow, false);
  assert.equal(d.reason, 'orphan-no-pr');
});

// ─── decidePushPermission: falha ao consultar PRs ────────────────────────────

test('decide: falha ao consultar PRs (null) → bloqueia por segurança', () => {
  // Safe-default: gh indisponível/rate-limited → bloqueia mesmo com issue aberta.
  const d = decidePushPermission({
    branch: 'agent/issue-146',
    isDeletionOnly: false,
    remoteExists: true,
    openPRs: null, // consulta falhou
    hasOpenIssue: true,
  });
  assert.equal(d.allow, false);
  assert.equal(d.reason, 'gh-failed');
});

// ─── precedência: protected vence tudo (exceto deletion) ────────────────────

test('decide: protected tem precedência sobre issue aberta no primeiro push', () => {
  // ainda que remoteExists=false + hasOpenIssue=true, protected bloqueia
  const d = decidePushPermission({
    branch: 'master',
    isDeletionOnly: false,
    remoteExists: false,
    openPRs: null,
    hasOpenIssue: true,
  });
  assert.equal(d.allow, false);
  assert.equal(d.reason, 'protected');
});

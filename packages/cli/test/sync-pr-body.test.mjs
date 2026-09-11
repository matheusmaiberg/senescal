/**
 * Testes do buildPRBody (sync/pr.mjs) — inclui CASO 6 (--body-file).
 * Rodar: node --test packages/cli/test/sync-pr-body.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildPRBody, isBranchUpToDateWithRemote } from '../src/github/sync/pr.mjs';

const issue = { number: 42 };
const meta = { body: 'Contexto da issue' };

// ─── isBranchUpToDateWithRemote (bug "ovo-galinha": push duplicado em sync pr) ─

test('isBranchUpToDateWithRemote: mesmo SHA local/remoto → true (pula push redundante)', () => {
  assert.equal(isBranchUpToDateWithRemote('abc123', 'abc123'), true);
});

test('isBranchUpToDateWithRemote: SHAs diferentes → false (push necessário)', () => {
  assert.equal(isBranchUpToDateWithRemote('abc123', 'def456'), false);
});

test('isBranchUpToDateWithRemote: branch não existe no remoto ainda (remoteSha vazio) → false', () => {
  assert.equal(isBranchUpToDateWithRemote('abc123', ''), false);
});

test('isBranchUpToDateWithRemote: localSha vazio (git rev-parse falhou/repo estranho) → false, fail-safe', () => {
  assert.equal(isBranchUpToDateWithRemote('', ''), false);
  assert.equal(isBranchUpToDateWithRemote('', 'abc123'), false);
});

test('buildPRBody: sem customBody usa o body da issue (Contexto)', () => {
  const body = buildPRBody(issue, meta, '');
  assert.match(body, /^Closes #42/);
  assert.match(body, /## Contexto/);
  assert.match(body, /Contexto da issue/);
  assert.match(body, /## Checklist/);
});

test('buildPRBody: customBody (--body-file) preserva o body do usuário', () => {
  const body = buildPRBody(issue, meta, '', { customBody: '## Meu body\n\nDetalhes que escrevi.' });
  assert.match(body, /^Closes #42/);
  assert.match(body, /## Meu body/);
  assert.match(body, /Detalhes que escrevi\./);
  // com customBody, o body da issue não é duplicado
  assert.doesNotMatch(body, /## Contexto/);
});

test('buildPRBody: customBody + tasks anexa a seção de Tarefas', () => {
  const tasks = '## Tarefas\n- [ ] tarefa 1\n- [x] tarefa 2';
  const body = buildPRBody(issue, meta, tasks, { customBody: 'Body principal' });
  assert.match(body, /Body principal/);
  assert.match(body, /## Tarefas/);
  assert.match(body, /tarefa 1/);
});

test('buildPRBody: sem body da issue e sem custom — só Closes + Checklist', () => {
  const body = buildPRBody(issue, { body: '' }, '');
  assert.match(body, /^Closes #42/);
  assert.match(body, /## Checklist/);
  assert.doesNotMatch(body, /## Contexto/);
});

test('buildPRBody: customBody em branco cai no body da issue', () => {
  const body = buildPRBody(issue, meta, '', { customBody: '   ' });
  assert.match(body, /## Contexto/);
});

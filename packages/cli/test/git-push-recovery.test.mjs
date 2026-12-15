/**
 * test/git-push-recovery.test.mjs — `git push` com a linha do remoto em destaque + retry transiente
 * (incidente 2026-10-07: `! [remote rejected] <branch> (Internal Server Error)`).
 * Também cobre createPullRequest / createSimpleIssue (retry sem duplicar).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { classifyPushFailure, extractRemoteLines, pushBranch } from '../src/github/lib/git-push.mjs';
import { createPullRequest } from '../src/github/lib/pr-create.mjs';
import { createSimpleIssue } from '../src/github/lib/issue-create.mjs';
import { GhApiError } from '../src/github/lib/gh-write.mjs';

const CFG = { retries: 3, baseMs: 0 };
const REJECT_500 = [
  'remote: ',
  'To https://github.com/o/r.git',
  ' ! [remote rejected] feat/x -> feat/x (Internal Server Error)',
  "error: failed to push some refs to 'https://github.com/o/r.git'",
].join('\n');

// ─── classificação ───────────────────────────────────────────────────────────

test('classifyPushFailure: remote rejected (Internal Server Error) → transiente e linha em destaque', () => {
  const c = classifyPushFailure(REJECT_500);
  assert.equal(c.transient, true);
  assert.equal(c.remoteLines[0], '! [remote rejected] feat/x -> feat/x (Internal Server Error)');
  assert.equal(c.headline, c.remoteLines[0]);
});

test('classifyPushFailure: rejeições permanentes NÃO são transientes', () => {
  assert.equal(classifyPushFailure(' ! [rejected] a -> a (non-fast-forward)').transient, false);
  assert.equal(classifyPushFailure(' ! [remote rejected] a -> a (protected branch hook declined)').transient, false);
  assert.equal(classifyPushFailure('remote: Permission to o/r.git denied to u.\nfatal: unable to access: The requested URL returned error: 403').transient, false);
  assert.equal(classifyPushFailure('error: failed to push some refs (pre-push hook failed)').transient, false);
});

test('classifyPushFailure: erros de rede/RPC 5xx são transientes', () => {
  assert.equal(classifyPushFailure('error: RPC failed; HTTP 502 curl 22 The requested URL returned error: 502').transient, true);
  assert.equal(classifyPushFailure('fatal: unable to access: Could not resolve host: github.com').transient, true);
});

test('extractRemoteLines: pega as linhas relevantes (no máx. 4)', () => {
  const l = extractRemoteLines(REJECT_500 + '\nremote: a\nremote: b\nremote: c');
  assert.ok(l.length <= 4);
  assert.ok(l.some((x) => x.startsWith('! [remote rejected]')));
});

// ─── pushBranch ──────────────────────────────────────────────────────────────

const fail = (stderr) => ({ status: 1, stdout: '', stderr });
const okPush = { status: 0, stdout: '', stderr: 'Branch set up to track...' };

function pusher(results) {
  const q = [...results];
  const calls = [];
  return { calls, exec: (program, args, opts) => { calls.push({ program, args, opts }); return q.length > 1 ? q.shift() : q[0]; } };
}

test('push: Internal Server Error seguido de sucesso → retry e ok (2 tentativas)', () => {
  const p = pusher([fail(REJECT_500), okPush]);
  const r = pushBranch({ branch: 'feat/x', cwd: '/r', timeout: 5 }, { exec: p.exec, sleep: () => {}, cfg: CFG, notify: () => {} });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 2);
  assert.deepEqual(p.calls[0].args, ['push', '-u', 'origin', 'feat/x']);
  assert.equal(p.calls[0].opts.cwd, '/r');
});

test('push: Internal Server Error persistente → mensagem destaca a linha do remoto + fix_hint de 5xx', () => {
  const p = pusher([fail(REJECT_500)]);
  const r = pushBranch({ branch: 'feat/x' }, { exec: p.exec, sleep: () => {}, cfg: CFG, notify: () => {} });
  assert.equal(r.ok, false);
  assert.equal(p.calls.length, 4, '1 + 3 retries');
  assert.match(r.message, /o remoto respondeu: ! \[remote rejected\] feat\/x -> feat\/x \(Internal Server Error\)/);
  assert.match(r.message, /4 tentativas/);
  assert.match(r.fixHint, /Internal Server Error/);
  assert.match(r.fixHint, /githubstatus\.com/);
  assert.doesNotMatch(r.fixHint, /^Verifique conectividade e permissões/, 'não é mais só a dica genérica');
});

test('push: non-fast-forward é permanente → 1 tentativa só, sem hint de 5xx', () => {
  const p = pusher([fail(' ! [rejected]        feat/x -> feat/x (non-fast-forward)\nerror: failed to push some refs')]);
  const r = pushBranch({ branch: 'feat/x' }, { exec: p.exec, sleep: () => {}, cfg: CFG, notify: () => {} });
  assert.equal(r.ok, false);
  assert.equal(p.calls.length, 1);
  assert.equal(r.transient, false);
  assert.doesNotMatch(r.fixHint ?? '', /githubstatus/);
});

test('push: falha local de hook (sem linha do remoto) → permanente, sem retry, mensagem traz o final do stderr', () => {
  const p = pusher([fail('pre-push: lint falhou\nerror: failed to push some refs to origin')]);
  const r = pushBranch({ branch: 'feat/x' }, { exec: p.exec, sleep: () => {}, cfg: CFG, notify: () => {} });
  assert.equal(r.ok, false);
  assert.equal(p.calls.length, 1);
  assert.match(r.message, /pre-push: lint falhou/);
  assert.equal(r.fixHint, null, 'caller aplica a dica própria');
});

// ─── createPullRequest ───────────────────────────────────────────────────────

const PR_ARGS = ['pr', 'create', '--title', 't', '--body-file', 'f.md', '--base', 'master'];
const opaque = () => new Error('sh(gh pr create --title t) saiu com status 1\nstderr: unexpected end of JSON input');

/** sh falso: create segue a fila `creates`; list devolve `listJson`. */
function fakeSh({ creates, listJson = '[]' }) {
  const q = [...creates];
  const calls = { create: 0, list: 0 };
  const sh = (program, args) => {
    assert.equal(program, 'gh');
    if (args[1] === 'list') { calls.list++; return listJson; }
    calls.create++;
    const next = q.length > 1 ? q.shift() : q[0];
    if (next instanceof Error) throw next;
    return next;
  };
  return { sh, calls };
}

test('PR: 5xx de corpo vazio seguido de sucesso → retry e devolve a URL', () => {
  const f = fakeSh({ creates: [opaque(), 'https://github.com/o/r/pull/3'] });
  const url = createPullRequest({ prArgs: PR_ARGS, branch: 'feat/x', cwd: '/r' }, { sh: f.sh, sleep: () => {}, cfg: CFG, notify: () => {} });
  assert.equal(url, 'https://github.com/o/r/pull/3');
  assert.equal(f.calls.create, 2);
});

test('PR: a tentativa "falha" já tinha criado o PR → reusa, NÃO cria de novo', () => {
  const f = fakeSh({ creates: [opaque()], listJson: '[{"url":"https://github.com/o/r/pull/9"}]' });
  const url = createPullRequest({ prArgs: PR_ARGS, branch: 'feat/x', cwd: '/r' }, { sh: f.sh, sleep: () => {}, cfg: CFG, notify: () => {} });
  assert.equal(url, 'https://github.com/o/r/pull/9');
  assert.equal(f.calls.create, 1);
});

test('PR: 5xx persistente → erro claro (GhApiError) após 4 tentativas, não "unexpected end of JSON input" puro', () => {
  const f = fakeSh({ creates: [opaque()] });
  let err;
  try { createPullRequest({ prArgs: PR_ARGS, branch: 'feat/x', cwd: '/r' }, { sh: f.sh, sleep: () => {}, cfg: CFG, notify: () => {} }); } catch (e) { err = e; }
  assert.ok(err instanceof GhApiError);
  assert.equal(f.calls.create, 4);
  assert.match(err.message, /^gh pr create falhou: unexpected end of JSON input/);
  assert.match(err.fixHint, /githubstatus\.com/);
});

test('P2-5: verify do PR filtra pela base (--base na listagem + baseRefName)', () => {
  const listCalls = [];
  let creates = 0;
  const sh = (_p, args) => {
    if (args[1] === 'list') {
      listCalls.push(args);
      return JSON.stringify([
        { url: 'https://github.com/o/r/pull/1', baseRefName: 'develop' },
        { url: 'https://github.com/o/r/pull/9', baseRefName: 'master' },
      ]);
    }
    creates++;
    throw opaque();
  };
  const url = createPullRequest({ prArgs: PR_ARGS, branch: 'feat/x', cwd: '/r' }, { sh, sleep: () => {}, cfg: CFG, notify: () => {} });
  assert.equal(url, 'https://github.com/o/r/pull/9', 'reusa o PR da MESMA base (master), não o de develop');
  assert.equal(creates, 1);
  assert.ok(listCalls[0].includes('--base') && listCalls[0].includes('master'), 'gh pr list recebe --base master');
});

test('PR: erro 4xx/validação não é retentado', () => {
  const f = fakeSh({ creates: [new Error('sh(gh pr create ...) saiu com status 1\nstderr: GraphQL: Validation Failed (createPullRequest) No commits between master and feat/x')] });
  let err;
  try { createPullRequest({ prArgs: PR_ARGS, branch: 'feat/x', cwd: '/r' }, { sh: f.sh, sleep: () => {}, cfg: CFG, notify: () => {} }); } catch (e) { err = e; }
  assert.equal(f.calls.create, 1);
  assert.equal(err.transient, false);
  assert.match(err.message, /No commits between/);
});

// ─── createSimpleIssue ───────────────────────────────────────────────────────

test('issue: retry transiente sem duplicar quando a issue já nasceu', () => {
  const now = new Date().toISOString();
  let creates = 0;
  const sh = (_p, args) => {
    if (args[1] === 'list') return JSON.stringify([{ url: 'https://github.com/o/r/issues/12', title: 'Bug: x', createdAt: now }]);
    creates++;
    throw opaque();
  };
  const r = createSimpleIssue({ title: 'Bug: x', body: 'b', cwd: '/r', _sh: sh, _sleep: () => {}, _cfg: CFG, _notify: () => {} });
  assert.equal(r.number, 12);
  assert.equal(creates, 1);
});

test('issue: 5xx persistente → GhApiError claro com fixHint', () => {
  const sh = (_p, args) => { if (args[1] === 'list') return '[]'; throw opaque(); };
  let err;
  try { createSimpleIssue({ title: 't', body: 'b', cwd: '/r', _sh: sh, _sleep: () => {}, _cfg: CFG, _notify: () => {} }); } catch (e) { err = e; }
  assert.ok(err instanceof GhApiError);
  assert.match(err.fixHint, /githubstatus\.com/);
});

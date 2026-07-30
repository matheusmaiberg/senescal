/**
 * test/issue-create.test.mjs — github/lib/issue-create.mjs (issue #283)
 *
 * Usa o parâmetro `_sh` (seam de teste) para injetar stub em vez de `sh()` real.
 * Nunca chama `gh` de verdade.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

import { createSimpleIssue } from '../src/github/lib/issue-create.mjs';

const FAKE_URL = 'https://github.com/owner/repo/issues/42';

test('createSimpleIssue: sucesso retorna { number, url } com args mínimos', () => {
  let capturedArgs = null;
  let capturedCwd = null;
  const stubSh = (program, args, opts) => {
    assert.equal(program, 'gh');
    capturedArgs = args;
    capturedCwd = opts?.cwd;
    return FAKE_URL;
  };

  const result = createSimpleIssue({
    title: 'Bug: algo',
    body: 'corpo\n',
    cwd: '/tmp/repo',
    _sh: stubSh,
  });
  assert.equal(result.number, 42);
  assert.equal(result.url, FAKE_URL);
  // Args: issue create --title <t> --body-file <tmp>
  assert.deepEqual(capturedArgs.slice(0, 4), ['issue', 'create', '--title', 'Bug: algo']);
  assert.equal(capturedArgs[4], '--body-file');
  assert.ok(capturedArgs[5].endsWith('.md'));
  assert.equal(capturedCwd, '/tmp/repo');
  // Sem labels nem assignee: nada após --body-file <tmp>
  assert.deepEqual(capturedArgs.slice(6), []);
});

test('createSimpleIssue: labels viram --label repetidos; assignee vira --assignee', () => {
  let capturedArgs = null;
  const stubSh = (_p, args) => {
    capturedArgs = args;
    return 'https://github.com/o/r/issues/7';
  };

  const result = createSimpleIssue({
    title: 'Título',
    body: 'b',
    labels: ['bug', 'urgent'],
    assignee: 'alice',
    cwd: '/r',
    _sh: stubSh,
  });
  assert.equal(result.number, 7);
  const idx = capturedArgs.indexOf('--body-file');
  const after = capturedArgs.slice(idx + 2);
  assert.deepEqual(after, ['--label', 'bug', '--label', 'urgent', '--assignee', 'alice']);
});

test('createSimpleIssue: assignee null/"" não gera --assignee', () => {
  let capturedArgs = null;
  const stubSh = (_p, args) => {
    capturedArgs = args;
    return 'https://github.com/o/r/issues/1';
  };

  createSimpleIssue({ title: 'T', body: 'b', assignee: null, cwd: '/r', _sh: stubSh });
  assert.ok(!capturedArgs.includes('--assignee'));

  createSimpleIssue({ title: 'T', body: 'b', assignee: '', cwd: '/r', _sh: stubSh });
  assert.ok(!capturedArgs.includes('--assignee'));
});

test('createSimpleIssue: propaga erro de sh() (consumidor faz o catch)', () => {
  const stubSh = () => { throw new Error('gh quebrou'); };

  assert.throws(
    () => createSimpleIssue({ title: 'T', body: 'b', cwd: '/r', _sh: stubSh }),
    /gh quebrou/,
  );
});

test('createSimpleIssue: tmp file é limpo após sucesso', () => {
  let tmpPath = null;
  const stubSh = (_p, args) => {
    const idx = args.indexOf('--body-file');
    tmpPath = args[idx + 1];
    return 'https://github.com/o/r/issues/1';
  };

  createSimpleIssue({ title: 'T', body: 'b', cwd: '/r', _sh: stubSh });
  assert.ok(!existsSync(tmpPath), `tmp ${tmpPath} deveria ter sido deletado`);
});

test('createSimpleIssue: tmp file é limpo mesmo quando sh() falha', () => {
  let tmpPath = null;
  const stubSh = (_p, args) => {
    const idx = args.indexOf('--body-file');
    tmpPath = args[idx + 1];
    throw new Error('boom');
  };

  assert.throws(
    () => createSimpleIssue({ title: 'T', body: 'b', cwd: '/r', _sh: stubSh }),
    /boom/,
  );
  assert.ok(!existsSync(tmpPath), `tmp ${tmpPath} deveria ter sido deletado mesmo na falha`);
});

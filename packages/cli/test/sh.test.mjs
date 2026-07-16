/**
 * test/sh.test.mjs — Wrapper de shell seguro (github/lib/sh.mjs)
 *
 * Foco: opts.env é repassado ao processo filho sem tocar process.env do pai
 * nem quebrar os call sites existentes (que não passam env); e o retry de erros
 * transientes (5xx/rede) reintroduzido na issue #144.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { sh, shAsync, isTransientError } from '../src/github/lib/sh.mjs';

test('sh: sem opts.env não altera process.env do pai', () => {
  const before = process.env.PRISMANAGE_TEST_MARKER;
  sh('node', ['-e', 'process.exit(0)']);
  assert.equal(process.env.PRISMANAGE_TEST_MARKER, before);
});

test('sh: opts.env injeta variável extra só no processo filho', () => {
  const out = sh('node', ['-e', 'process.stdout.write(process.env.PRISMANAGE_TEST_MARKER || "")'], {
    env: { PRISMANAGE_TEST_MARKER: 'from-opts' },
  });
  assert.equal(out, 'from-opts');
  assert.notEqual(process.env.PRISMANAGE_TEST_MARKER, 'from-opts');
});

test('sh: opts.env sobrescreve uma var já presente no ambiente herdado', () => {
  const out = sh('node', ['-e', 'process.stdout.write(process.env.LC_ALL || "")'], {
    env: { LC_ALL: 'pt_BR.UTF-8' },
  });
  assert.equal(out, 'pt_BR.UTF-8');
});

test('sh: sem opts.env mantém o default LC_ALL=C (comportamento anterior)', () => {
  const out = sh('node', ['-e', 'process.stdout.write(process.env.LC_ALL || "")']);
  assert.equal(out, 'C');
});

test('shAsync: opts.env injeta variável extra só no processo filho', async () => {
  const out = await shAsync('node', ['-e', 'process.stdout.write(process.env.PRISMANAGE_TEST_MARKER || "")'], {
    env: { PRISMANAGE_TEST_MARKER: 'from-opts-async' },
  });
  assert.equal(out, 'from-opts-async');
  assert.notEqual(process.env.PRISMANAGE_TEST_MARKER, 'from-opts-async');
});

test('shAsync: sem opts.env mantém o default LC_ALL=C (comportamento anterior)', async () => {
  const out = await shAsync('node', ['-e', 'process.stdout.write(process.env.LC_ALL || "")']);
  assert.equal(out, 'C');
});

// ─── isTransientError (classificação pura) ────────────────────────────────────

test('isTransientError: HTTP 5xx no stderr é transiente', () => {
  assert.equal(isTransientError({ message: 'sh(gh api x) saiu com status 1\nstderr: gh: HTTP 503 Service Unavailable' }), true);
  assert.equal(isTransientError({ message: 'HTTP 502 Bad Gateway' }), true);
});

test('isTransientError: gh decodando HTML como JSON é transiente (Unicorn page)', () => {
  assert.equal(isTransientError({ message: "sh(gh api x) saiu com status 1\nstderr: invalid character '<' looking for beginning of value" }), true);
});

test('isTransientError: Node JSON.parse em corpo HTML é transiente', () => {
  assert.equal(isTransientError({ message: "Unexpected token '<' in JSON at position 0" }), true);
});

test('isTransientError: erros de rede são transientes', () => {
  assert.equal(isTransientError({ message: 'fetch failed: getaddrinfo ENOTFOUND api.github.com' }), true);
  assert.equal(isTransientError({ message: 'sh(curl https://x): ECONNRESET 54' }), true);
  assert.equal(isTransientError({ message: 'socket hang up' }), true);
});

test('isTransientError: HTTP 4xx NÃO é transiente', () => {
  assert.equal(isTransientError({ message: 'stderr: HTTP 404 Not Found' }), false);
  assert.equal(isTransientError({ message: '422 Unprocessable Entity (already_exists)' }), false);
});

test('isTransientError: falha lógica (status != 0 por causa real) NÃO é transiente', () => {
  assert.equal(isTransientError({ message: 'sh(git status) saiu com status 128\nstderr: fatal: not a git repository' }), false);
});

test('isTransientError: entrada vazia/ausente NÃO é transiente', () => {
  assert.equal(isTransientError({}), false);
  assert.equal(isTransientError({ message: '' }), false);
  assert.equal(isTransientError(null), false);
});

// ─── retry (integração via subprocesso real) ──────────────────────────────────

/** Monta um script node que conta quantas vezes rodou (num arq temp) e falha
 *  com erro transiente até a N-ésima chamada. */
function makeFlakyScript(counterPath, succeedOnOrAfter, transientMsg = 'HTTP 503 Service Unavailable') {
  return [
    'const fs=require("fs");const c=' + JSON.stringify(counterPath) + ';',
    'let n=parseInt(fs.readFileSync(c,"utf8")||"0",10)+1;',
    'fs.writeFileSync(c,String(n));',
    'if(n<' + succeedOnOrAfter + '){process.stderr.write(' + JSON.stringify(transientMsg) + ');process.exit(1);}',
    'process.stdout.write("ok");',
  ].join('');
}

test('sh: retry transiente (HTTP 503) e recupera na 2ª tentativa', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-retry-'));
  const counter = path.join(dir, 'n.txt');
  fs.writeFileSync(counter, '0');
  const out = sh('node', ['-e', makeFlakyScript(counter, 2)]);
  assert.equal(out, 'ok');
  assert.equal(fs.readFileSync(counter, 'utf8'), '2', 'deve ter tentado exatamente 2 vezes');
});

test('sh: retry transiente (invalid character "<") também recupera', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-retry-html-'));
  const counter = path.join(dir, 'n.txt');
  fs.writeFileSync(counter, '0');
  const out = sh('node', ['-e', makeFlakyScript(counter, 2, "invalid character '<' looking for beginning of value")]);
  assert.equal(out, 'ok');
  assert.equal(fs.readFileSync(counter, 'utf8'), '2');
});

test('sh: erro NÃO-transiente (4xx/lógico) NÃO retria', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-noretry-'));
  const counter = path.join(dir, 'n.txt');
  fs.writeFileSync(counter, '0');
  const script = [
    'const fs=require("fs");const c=' + JSON.stringify(counter) + ';',
    'let n=parseInt(fs.readFileSync(c,"utf8")||"0",10)+1;',
    'fs.writeFileSync(c,String(n));',
    'process.stderr.write("fatal: not a git repository");process.exit(1);',
  ].join('');
  assert.throws(() => sh('node', ['-e', script]));
  assert.equal(fs.readFileSync(counter, 'utf8'), '1', 'não deve ter retentado');
});

test('shAsync: retry transiente (HTTP 503) e recupera na 2ª tentativa', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-async-retry-'));
  const counter = path.join(dir, 'n.txt');
  fs.writeFileSync(counter, '0');
  const out = await shAsync('node', ['-e', makeFlakyScript(counter, 2)]);
  assert.equal(out, 'ok');
  assert.equal(fs.readFileSync(counter, 'utf8'), '2');
});

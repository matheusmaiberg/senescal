/**
 * test/file-lock.test.mjs — lib/file-lock.mjs (issue #254)
 *
 * Cobre withFileLock: execução + retorno do valor de fn, limpeza do lock file
 * no finally, remoção de lock órfão (staleMs), timeout quando o lock está
 * detido e não é órfão, exclusão mútua (lock pré-existente bloqueia até
 * timeout/staleness) e propagação de erro de fn (lock ainda é liberado).
 *
 * Rodar: `cd packages/cli && node --test test/file-lock.test.mjs`
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { withFileLock } from '../src/lib/file-lock.mjs';

function tmpFile(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return path.join(dir, 'target.json');
}

test('withFileLock: executa fn e retorna o valor dela; não sobra lock file', () => {
  const file = tmpFile('file-lock-basic-');
  const result = withFileLock(file, () => 42);
  assert.equal(result, 42);
  assert.equal(fs.existsSync(`${file}.lock`), false, 'lock file deve ser removido no finally');
});

test('withFileLock: lock órfão (mtime > staleMs) é removido e fn roda', () => {
  const file = tmpFile('file-lock-stale-');
  const lockPath = `${file}.lock`;
  fs.writeFileSync(lockPath, '');
  // Recua o mtime do lock pra garantir que já é "velho" no instante do teste,
  // sem depender de sleep real (staleMs=1 + mtime no passado é suficiente).
  const past = new Date(Date.now() - 1000);
  fs.utimesSync(lockPath, past, past);

  let ran = false;
  const result = withFileLock(file, () => {
    ran = true;
    return 'ok';
  }, { staleMs: 1, timeoutMs: 2000, retryDelayMs: 5 });

  assert.equal(ran, true, 'fn deve rodar após o lock órfão ser removido');
  assert.equal(result, 'ok');
  assert.equal(fs.existsSync(lockPath), false);
});

test('withFileLock: lock detido e não-órfão (staleMs grande) + timeoutMs pequeno → lança timeout, fn nunca roda', () => {
  const file = tmpFile('file-lock-timeout-');
  const lockPath = `${file}.lock`;
  fs.writeFileSync(lockPath, '');

  let ran = false;
  assert.throws(
    () => withFileLock(file, () => { ran = true; }, { timeoutMs: 50, staleMs: 60_000, retryDelayMs: 10 }),
    /timeout/i,
  );
  assert.equal(ran, false, 'fn não deve rodar quando o lock não é liberado');

  // limpeza manual — o lock nunca foi nosso, withFileLock não deve tê-lo tocado
  fs.rmSync(lockPath, { force: true });
});

test('withFileLock: exclusão mútua — lock pré-existente (criado "por fora") bloqueia até timeout', () => {
  const file = tmpFile('file-lock-mutex-');
  const lockPath = `${file}.lock`;

  // Simula uma 2ª chamada concorrente: cria o lock manualmente ANTES de chamar
  // withFileLock — como tudo aqui é síncrono, a exclusão mútua real é provada
  // pelo fato de que fn NÃO roda enquanto o lock (não-órfão) segue no disco.
  fs.writeFileSync(lockPath, '');

  let ran = false;
  assert.throws(
    () => withFileLock(file, () => { ran = true; }, { timeoutMs: 40, staleMs: 60_000, retryDelayMs: 10 }),
    /timeout/i,
  );
  assert.equal(ran, false, 'a "2ª chamada" não deve rodar fn enquanto o lock da "1ª" está de pé');

  fs.rmSync(lockPath, { force: true });
});

test('withFileLock: fn que lança propaga o erro original, mas libera o lock (finally)', () => {
  const file = tmpFile('file-lock-throw-');
  const boom = new Error('boom');

  assert.throws(
    () => withFileLock(file, () => { throw boom; }),
    (err) => err === boom,
  );
  assert.equal(fs.existsSync(`${file}.lock`), false, 'lock deve ser liberado mesmo quando fn lança');

  // prova que o lock realmente foi liberado: uma chamada seguinte roda sem timeout.
  const result = withFileLock(file, () => 'depois-do-erro');
  assert.equal(result, 'depois-do-erro');
});

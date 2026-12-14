/**
 * test/args.test.mjs — lib/args.mjs (regressão da flaw make-flaw-flag-fix-booleana /
 * args-fix-boolean-colide-make-flaw).
 *
 * `--fix` era listada em BOOLEAN_FLAGS: `--fix "corrigir X"` engolia o valor e
 * virava positional, com `flags.fix === true`. Removida de BOOLEAN_FLAGS — deve
 * se comportar como qualquer outra flag de valor (consome o próximo token,
 * exceto se ele também for uma flag).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs } from '../src/lib/args.mjs';

test('parseArgs: --fix "valor com espaço" captura o valor (não é mais sempre-booleana)', () => {
  const { flags, positional } = parseArgs(['--fix', 'corrigir o parser', '--casa', '#398']);
  assert.equal(flags.fix, 'corrigir o parser');
  assert.equal(flags.casa, '#398');
  assert.deepEqual(positional, []);
});

test('parseArgs: --fix=valor continua funcionando (forma antiga)', () => {
  const { flags } = parseArgs(['--fix=corrigir o parser']);
  assert.equal(flags.fix, 'corrigir o parser');
});

test('parseArgs: --fix seguido de outra flag vira booleano (sem valor pra consumir)', () => {
  const { flags } = parseArgs(['--check', '--fix']);
  assert.equal(flags.check, true);
  assert.equal(flags.fix, true);
});

test('parseArgs: --fix no fim do argv vira booleano', () => {
  const { flags } = parseArgs(['--check', '--fix']);
  assert.equal(flags.fix, true);
});

test('parseArgs: flags sempre-booleanas continuam não consumindo o próximo token', () => {
  const { flags, positional } = parseArgs(['--admin', '203']);
  assert.equal(flags.admin, true);
  assert.deepEqual(positional, ['203']);
});

test('parseArgs: flags no-* sempre-booleanas não consomem o próximo token', () => {
  // Regressão: --no-cleanup/--no-sync/--no-env/--no-node-modules/--no-activate
  // faltavam em BOOLEAN_FLAGS — antes do posicional elas engoliam o alvo
  // (ex.: `sync done --no-cleanup 473` perdia o 473).
  for (const flag of ['--no-cleanup', '--no-sync', '--no-env', '--no-node-modules', '--no-activate', '--preserve-existing']) {
    const { flags, positional } = parseArgs([flag, 'alvo']);
    assert.equal(flags[flag.slice(2)], true, flag);
    assert.deepEqual(positional, ['alvo'], flag);
  }
});

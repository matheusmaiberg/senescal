/**
 * test/sh.test.mjs — Wrapper de shell seguro (github/lib/sh.mjs)
 *
 * Foco: opts.env é repassado ao processo filho sem tocar process.env do pai
 * nem quebrar os call sites existentes (que não passam env).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { sh, shAsync } from '../src/github/lib/sh.mjs';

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

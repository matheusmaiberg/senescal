/**
 * test/run-resolve-spawn.test.mjs — lib/run.mjs resolveSpawn (regressão da flaw
 * pre-push-agregador-spawn-pnpm-enoent-windows).
 *
 * `spawn('pnpm', args, { shell: false })` não resolve o shim `.cmd` do pnpm no
 * Windows (Node 24+ bloqueia spawn direto de .cmd/.bat — EINVAL/ENOENT).
 * resolveSpawn envolve comandos shell conhecidos com `cmd /c` só no win32.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveSpawn } from '../src/lib/run.mjs';

test('resolveSpawn: pnpm no win32 vira cmd /c pnpm ...; em outra plataforma passa direto', () => {
  const { program, args, shell } = resolveSpawn('pnpm', ['run', 'test']);
  assert.equal(shell, false, 'nunca usa shell:true (evita injection)');
  if (process.platform === 'win32') {
    assert.equal(program, 'cmd');
    assert.deepEqual(args, ['/c', 'pnpm', 'run', 'test']);
  } else {
    assert.equal(program, 'pnpm');
    assert.deepEqual(args, ['run', 'test']);
  }
});

test('resolveSpawn: binário comum (node) nunca é envolto em cmd /c', () => {
  const { program, args } = resolveSpawn('node', ['-e', 'process.exit(0)']);
  assert.equal(program, 'node');
  assert.deepEqual(args, ['-e', 'process.exit(0)']);
});

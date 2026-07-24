/**
 * test/sync-close.test.mjs — github sync close (fecha issue com motivo, sem gh cru)
 * Puro — sem rede. Rodar: cd packages/cli && node --test test/sync-close.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import closePlugin, { validateReason, buildCloseArgs, REASON_MAP } from '../src/github/sync/close.mjs';

test('validateReason: not-planned → "not planned" (gh usa espaço, não hífen/underscore)', () => {
  assert.deepEqual(validateReason('not-planned'), { ok: true, ghReason: 'not planned' });
});

test('validateReason: completed → "completed"', () => {
  assert.deepEqual(validateReason('completed'), { ok: true, ghReason: 'completed' });
});

test('validateReason: valor inválido/ausente → erro com fix_hint', () => {
  const bad = validateReason('duplicate');
  assert.equal(bad.ok, false);
  assert.match(bad.fix_hint, /not-planned/);

  const missing = validateReason(undefined);
  assert.equal(missing.ok, false);
});

test('REASON_MAP: só os 2 motivos suportados pelo gh issue close', () => {
  assert.deepEqual(Object.keys(REASON_MAP).sort(), ['completed', 'not-planned']);
});

test('buildCloseArgs: monta gh issue close <n> --reason <motivo>', () => {
  assert.deepEqual(buildCloseArgs(238, 'not planned'), ['issue', 'close', '238', '--reason', 'not planned']);
});

test('plugin: default export válido (descoberta por convenção)', () => {
  assert.equal(closePlugin.name, 'github-sync-close');
  assert.equal(typeof closePlugin.run, 'function');
  assert.equal(closePlugin.supports_dry_run, true);
});

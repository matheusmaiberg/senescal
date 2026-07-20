/**
 * test/sync-retarget.test.mjs — github sync retarget (base de PR stacked via REST)
 * Puro — sem rede. Rodar: cd packages/cli && node --test test/sync-retarget.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import retargetPlugin, { buildRetargetPlan, buildRetargetRestArgs } from '../src/github/sync/retarget.mjs';

test('buildRetargetPlan: PR + base válidos → ok normalizado', () => {
  assert.deepEqual(buildRetargetPlan({ prNumber: 194, baseRef: 'master' }),
    { ok: true, prNumber: 194, baseRef: 'master' });
});

test('buildRetargetPlan: trim na base', () => {
  assert.equal(buildRetargetPlan({ prNumber: 1, baseRef: '  feat/x  ' }).baseRef, 'feat/x');
});

test('buildRetargetPlan: base ausente/boolean → erro obrigatório', () => {
  assert.equal(buildRetargetPlan({ prNumber: 1, baseRef: true }).ok, false);
  assert.equal(buildRetargetPlan({ prNumber: 1 }).ok, false);
  assert.equal(buildRetargetPlan({ prNumber: 1, baseRef: '   ' }).ok, false);
});

test('buildRetargetPlan: PR inválido → erro', () => {
  assert.equal(buildRetargetPlan({ prNumber: 0, baseRef: 'master' }).ok, false);
  assert.equal(buildRetargetPlan({ prNumber: 'x', baseRef: 'master' }).ok, false);
});

test('buildRetargetRestArgs: PATCH pulls/<n> com base — NUNCA gh pr edit', () => {
  const a = buildRetargetRestArgs('o', 'r', 194, 'master');
  assert.deepEqual(a, ['api', 'repos/o/r/pulls/194', '-X', 'PATCH', '-f', 'base=master']);
  assert.equal(a.includes('edit'), false); // prova: não usa `gh pr edit --base`
});

test('plugin: default export válido (descoberta por convenção)', () => {
  assert.equal(retargetPlugin.name, 'github-sync-retarget');
  assert.equal(typeof retargetPlugin.run, 'function');
  assert.equal(retargetPlugin.supports_dry_run, true);
});

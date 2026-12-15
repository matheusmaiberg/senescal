/**
 * test/github-sync-set-milestone.test.mjs — github sync set-milestone (atribui issue a milestone)
 * Puro — sem rede. Rodar: cd packages/cli && node --test test/github-sync-set-milestone.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import setMilestonePlugin, { parseSetMilestoneArgs } from '../src/github/sync/set-milestone.mjs';

test('parseSetMilestoneArgs: issue "123" + query → { issueNumber: 123, query }', () => {
  assert.deepEqual(parseSetMilestoneArgs(['123', 'app-layer/f3']), {
    ok: true,
    issueNumber: 123,
    query: 'app-layer/f3',
  });
});

test('parseSetMilestoneArgs: issue "#123" → mesmo número', () => {
  assert.deepEqual(parseSetMilestoneArgs(['#123', 'app-layer/f3']), {
    ok: true,
    issueNumber: 123,
    query: 'app-layer/f3',
  });
});

test('parseSetMilestoneArgs: query ausente → erro com fix_hint de uso', () => {
  const res = parseSetMilestoneArgs(['123']);
  assert.equal(res.ok, false);
  assert.match(res.message, /milestoneQuery/);
  assert.match(res.fix_hint, /sync set-milestone/);
});

test('parseSetMilestoneArgs: sem posicionais → erro com fix_hint de uso', () => {
  const res = parseSetMilestoneArgs([]);
  assert.equal(res.ok, false);
  assert.match(res.fix_hint, /sync set-milestone/);

  const missing = parseSetMilestoneArgs(undefined);
  assert.equal(missing.ok, false);
});

test('parseSetMilestoneArgs: issue não-numérica → erro acionável', () => {
  const res = parseSetMilestoneArgs(['abc', 'app-layer/f3']);
  assert.equal(res.ok, false);
  assert.match(res.message, /Issue inválida/);
  assert.match(res.fix_hint, /número da issue/);
});

test('parseSetMilestoneArgs: issue 0 → erro acionável', () => {
  const res = parseSetMilestoneArgs(['0', 'app-layer/f3']);
  assert.equal(res.ok, false);
  assert.match(res.fix_hint, /número da issue/);
});

test('parseSetMilestoneArgs: posicionais extras → erro listando os extras', () => {
  const res = parseSetMilestoneArgs(['123', 'app-layer/f3', 'extra']);
  assert.equal(res.ok, false);
  assert.match(res.message, /extras/);
  assert.match(res.message, /extra/);
  assert.match(res.fix_hint, /sync set-milestone/);
});

test('parseSetMilestoneArgs: query só com espaços → erro de query ausente', () => {
  const res = parseSetMilestoneArgs(['123', '   ']);
  assert.equal(res.ok, false);
  assert.match(res.message, /milestoneQuery/);
});

test('plugin: default export válido (descoberta por convenção)', () => {
  assert.equal(setMilestonePlugin.name, 'github-sync-set-milestone');
  assert.equal(typeof setMilestonePlugin.run, 'function');
  assert.equal(setMilestonePlugin.supports_dry_run, true);
});

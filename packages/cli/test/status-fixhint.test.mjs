import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repoConfigMissing } from '../src/github/lib/config.mjs';
import { repoConfigGuard } from '../src/github/check/status.mjs';

test('repoConfigMissing: owner vazio → "owner"', () => {
  assert.equal(repoConfigMissing('', 'x'), 'owner');
});

test('repoConfigMissing: name vazio → "name"', () => {
  assert.equal(repoConfigMissing('a', ''), 'name');
});

test('repoConfigMissing: ambos preenchidos → null', () => {
  assert.equal(repoConfigMissing('acme', 'repo'), null);
});

test('repoConfigGuard: config vazio → fix_hint de config, NÃO de permissão', () => {
  const g = repoConfigGuard('', '');
  assert.equal(g.ok, false);
  assert.match(g.fix_hint, /config\.json/);
  assert.doesNotMatch(g.fix_hint, /permiss/i);
  assert.doesNotMatch(g.fix_hint, /auth refresh/i);
});

test('repoConfigGuard: config preenchido → null (segue para o gh)', () => {
  assert.equal(repoConfigGuard('acme', 'repo'), null);
});

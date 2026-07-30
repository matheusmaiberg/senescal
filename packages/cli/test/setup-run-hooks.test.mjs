/**
 * Testes de packages/cli/src/setup/run/hooks.mjs — lista de hooks ativos e
 * presença dos arquivos correspondentes em hooks/.
 * Rodar: node --test packages/cli/test/setup-run-hooks.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ACTIVE_HOOKS } from '../src/setup/run/hooks.mjs';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOKS_DIR = path.join(PKG_ROOT, 'hooks');

test('ACTIVE_HOOKS inclui post-merge', () => {
  assert.ok(ACTIVE_HOOKS.includes('post-merge'));
});

test('todo hook listado tem shim + .cjs no diretório hooks/', () => {
  for (const h of ACTIVE_HOOKS) {
    assert.ok(fs.existsSync(path.join(HOOKS_DIR, h)), `shim ausente: ${h}`);
    assert.ok(fs.existsSync(path.join(HOOKS_DIR, `${h}.cjs`)), `.cjs ausente: ${h}.cjs`);
  }
});

test('post-merge.cjs nunca bloqueia (termina em process.exit(0) incondicional)', () => {
  const src = fs.readFileSync(path.join(HOOKS_DIR, 'post-merge.cjs'), 'utf-8');
  assert.match(src, /\.finally\(\(\) => process\.exit\(0\)\)/, 'esperava process.exit(0) incondicional no finally');
});

test('post-merge.cjs guarda por process.cwd() via isWorktree (não hand-rola parser de worktree)', () => {
  const src = fs.readFileSync(path.join(HOOKS_DIR, 'post-merge.cjs'), 'utf-8');
  assert.match(src, /isWorktree\(process\.cwd\(\)\)/);
  assert.doesNotMatch(src, /worktree list --porcelain/, 'não deveria reimplementar o parser — reusar isWorktree de #lib/git');
});

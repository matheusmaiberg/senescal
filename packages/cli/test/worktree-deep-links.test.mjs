/**
 * worktree-deep-links.test.mjs — unlinkDeepDirLinks (agent/lib/worktree.mjs).
 * Regressão: junction de node_modules FORA do alcance de
 * unlinkNodeModulesLinks (raiz/workspace globs) era seguida pelo
 * `git worktree remove --force` e apagava o alvo no dir principal.
 * Rodar: cd packages/cli && node --test test/worktree-deep-links.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unlinkDeepDirLinks } from '../src/agent/lib/worktree.mjs';

const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

function mkdtemp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('unlinkDeepDirLinks: desvincula junctions profundas sem tocar o alvo', () => {
  const base = mkdtemp('deep-links-');
  const target = path.join(base, 'target-real');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'marker.txt'), 'intocado');

  const wt = path.join(base, 'wt');
  const deep = path.join(wt, 'packages', 'cli');
  fs.mkdirSync(deep, { recursive: true });
  fs.symlinkSync(target, path.join(deep, 'node_modules'), LINK_TYPE);
  fs.symlinkSync(target, path.join(wt, 'node_modules'), LINK_TYPE);
  // Symlink para ARQUIVO não é arrastado pelo remove recursivo — fica.
  const fileTarget = path.join(base, 'file.txt');
  fs.writeFileSync(fileTarget, 'x');
  fs.symlinkSync(fileTarget, path.join(wt, 'file-link'), 'file');

  try {
    const { unlinked, remaining } = unlinkDeepDirLinks(wt);
    assert.deepEqual(remaining, [], 'nenhum link de diretório pode sobrar');
    assert.equal(unlinked.length, 2, `esperados 2 junctions desvinculados, veio ${unlinked.length}`);
    assert.equal(fs.readFileSync(path.join(target, 'marker.txt'), 'utf-8'), 'intocado');
    assert.equal(fs.existsSync(path.join(wt, 'file-link')), true, 'link de arquivo preservado');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('unlinkDeepDirLinks: worktree inexistente devolve vazio sem lançar', () => {
  assert.deepEqual(unlinkDeepDirLinks(path.join(os.tmpdir(), 'nao-existe-xyz-123')), { unlinked: [], remaining: [] });
});

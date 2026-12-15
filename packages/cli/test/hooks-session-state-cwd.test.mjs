/**
 * test/hooks-session-state-cwd.test.mjs —
 * templates/claude/hooks/conditions/session-state.mjs
 *
 * Cobre o repasse do cwd do payload ao spawn de `senescal agent check
 * session` (#491): o hook roda no cwd da sessão principal, mas os guards
 * dirty-tree/protected-branch devem avaliar a árvore do cwd da OPERAÇÃO
 * (worktree isolada). E o cache fast (TTL 5s) é chaveado por cwd.
 *
 * Desenho: shim de `senescal` num PATH temporário que imprime o cwd
 * observado (results[0].signals.cwdSeen) e conta invocações num arquivo
 * ($SENESCAL_SHIM_COUNT). Cada teste usa dirs temporários únicos — as
 * chaves de cache do módulo importado persistem entre os testes do arquivo.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { checkSessionFast, checkSessionFull } from '../templates/claude/hooks/conditions/session-state.mjs';

const COUNT_ENV = 'SENESCAL_SHIM_COUNT';

// ─── helpers ────────────────────────────────────────────────────────────────

function makeShimDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'senescal-shim-'));
  const countFile = path.join(dir, 'count.txt');
  if (process.platform === 'win32') {
    // %CD:\=/% converte '\' p/ '/' — caminho Windows com '\' quebraria o JSON.
    const lines = [
      '@echo off',
      `echo invocation>>"%${COUNT_ENV}%"`,
      'echo {"results":[{"ok":true,"signals":{"cwdSeen":"%CD:\\=/%","dirty":false,"isMain":false,"onProtected":false,"behind":0,"detached":true,"branch":""}}]}',
    ];
    fs.writeFileSync(path.join(dir, 'senescal.cmd'), lines.join('\r\n') + '\r\n');
  } else {
    const lines = [
      '#!/bin/sh',
      `echo invocation >> "$${COUNT_ENV}"`,
      `printf '{"results":[{"ok":true,"signals":{"cwdSeen":"%s","dirty":false,"isMain":false,"onProtected":false,"behind":0,"detached":true,"branch":""}}]}\\n' "$PWD"`,
    ];
    const shim = path.join(dir, 'senescal');
    fs.writeFileSync(shim, lines.join('\n') + '\n');
    fs.chmodSync(shim, 0o755);
  }
  return { dir, countFile };
}

function countInvocations(countFile) {
  try {
    return fs.readFileSync(countFile, 'utf8').split('\n').filter(Boolean).length;
  } catch {
    return 0;
  }
}

function normalizeCwd(p) {
  let v = String(p).replaceAll('\\', '/');
  if (process.platform === 'win32') v = v.toLowerCase();
  return v.replace(/\/+$/, '');
}

function expectedCwd(dir) {
  try {
    return fs.realpathSync(dir);
  } catch {
    return dir;
  }
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* já removido — ignora */
  }
}

// Seta PATH (com shim) + arquivo de contagem; retorna restaurador p/ finally.
function withShimPath(shimDir, countFile) {
  const origPath = process.env.PATH;
  const origCount = process.env[COUNT_ENV];
  process.env.PATH = shimDir + path.delimiter + (origPath || '');
  process.env[COUNT_ENV] = countFile;
  return () => {
    if (origPath === undefined) delete process.env.PATH;
    else process.env.PATH = origPath;
    if (origCount === undefined) delete process.env[COUNT_ENV];
    else process.env[COUNT_ENV] = origCount;
  };
}

// ─── repasse de cwd + cache por cwd ─────────────────────────────────────────

test('checkSessionFast(cwd): spawn roda no cwd repassado e o cache é por cwd', () => {
  const { dir: shimDir, countFile } = makeShimDir();
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'checksession-a-'));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'checksession-b-'));
  const restore = withShimPath(shimDir, countFile);
  try {
    const first = checkSessionFast(dirA);
    assert.ok(first, 'resultado do shim esperado');
    assert.equal(normalizeCwd(first.signals.cwdSeen), normalizeCwd(expectedCwd(dirA)));
    assert.notEqual(normalizeCwd(first.signals.cwdSeen), normalizeCwd(process.cwd()));
    assert.equal(countInvocations(countFile), 1);

    // Mesmo cwd dentro do TTL → cache, sem novo spawn.
    const second = checkSessionFast(dirA);
    assert.equal(second, first);
    assert.equal(countInvocations(countFile), 1);

    // Outro cwd → novo spawn, avaliando a árvore de dirB.
    const third = checkSessionFast(dirB);
    assert.ok(third, 'resultado do shim esperado');
    assert.equal(normalizeCwd(third.signals.cwdSeen), normalizeCwd(expectedCwd(dirB)));
    assert.equal(countInvocations(countFile), 2);

    // checkSessionFull também repassa o cwd.
    const full = checkSessionFull(dirB);
    assert.ok(full, 'resultado do shim esperado');
    assert.equal(normalizeCwd(full.signals.cwdSeen), normalizeCwd(expectedCwd(dirB)));
    assert.equal(countInvocations(countFile), 3);
  } finally {
    restore();
    cleanup(shimDir);
    cleanup(dirA);
    cleanup(dirB);
  }
});

// ─── fail-open ──────────────────────────────────────────────────────────────

test('checkSessionFast(cwd inexistente): retorna null sem lançar', () => {
  const { dir: shimDir, countFile } = makeShimDir();
  const missing = path.join(os.tmpdir(), `checksession-missing-${process.pid}-${Date.now()}`);
  const restore = withShimPath(shimDir, countFile);
  try {
    assert.equal(fs.existsSync(missing), false);
    assert.equal(checkSessionFast(missing), null);
  } finally {
    restore();
    cleanup(shimDir);
  }
});

test('checkSessionFast sem senescal no PATH: retorna null sem lançar', () => {
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'senescal-empty-'));
  const dirC = fs.mkdtempSync(path.join(os.tmpdir(), 'checksession-c-'));
  const origPath = process.env.PATH;
  process.env.PATH = emptyDir;
  try {
    assert.equal(checkSessionFast(dirC), null);
  } finally {
    if (origPath === undefined) delete process.env.PATH;
    else process.env.PATH = origPath;
    cleanup(emptyDir);
    cleanup(dirC);
  }
});

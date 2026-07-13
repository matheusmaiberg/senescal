/**
 * test/setup-check-cli.test.mjs — setup/check/cli.mjs
 *
 * Foco: o check só se aplica quando o projeto provisionou os hooks do Claude
 * Code (senão é no-op ok:true) — e reporta ok:false com fix_hint acionável
 * quando `prismanage` de fato não resolve no PATH.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import cliCheckPlugin from '../src/setup/check/cli.mjs';

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

test('setup check cli: sem .claude/hooks/session-guard.mjs — ok:true, no-op', async () => {
  const dir = tmpDir('scc-noop-');
  try {
    const result = await cliCheckPlugin.run({ paths: { root: dir } });
    assert.equal(result.ok, true);
    assert.match(result.message, /não provisionou os hooks/);
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('setup check cli: hooks presentes + PATH quebrado — ok:false com fix_hint acionável', async () => {
  const dir = tmpDir('scc-broken-path-');
  try {
    const hooksDir = nodePath.join(dir, '.claude', 'hooks');
    fsSync.mkdirSync(hooksDir, { recursive: true });
    fsSync.writeFileSync(nodePath.join(hooksDir, 'session-guard.mjs'), '// stub', 'utf8');

    // Isola do PATH real da máquina de dev (onde `prismanage` está linkado)
    // pra exercitar deterministicamente o ramo "não resolve".
    const originalPath = process.env.PATH;
    const originalPathWin = process.env.Path;
    process.env.PATH = '';
    process.env.Path = '';
    try {
      const result = await cliCheckPlugin.run({ paths: { root: dir } });
      assert.equal(result.ok, false);
      assert.match(result.message, /não resolve no PATH/);
      assert.match(result.fix_hint, /npm install -g prismanage|npm link/);
    } finally {
      process.env.PATH = originalPath;
      process.env.Path = originalPathWin;
    }
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// Nota: não há teste para "hooks presentes + PATH ok" — dependeria do estado
// ambiente real da máquina (prismanage linkado globalmente), o que sob carga
// (suíte inteira rodando em paralelo) pode falhar por contenção ao criar
// processos no Windows, não por bug de lógica. Mesma disciplina de
// setup-check-personas.test.mjs: nunca assertar sucesso de uma chamada
// externa real, só os ramos determinísticos (ausente/ok:false e no-op).

/**
 * test/env-loader.test.mjs — Carregamento hierárquico de .env
 *
 * Cobre o parser readDotEnv, a prioridade de loadEnvHierarchy
 * (shell > cli-global > projeto) e os helpers de origem.
 *
 * Hermético: tmp dirs + restauração de process.env/cache entre casos.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  ENV_SOURCES,
  readDotEnv,
  loadEnvHierarchy,
  getLoadedSources,
  getLoadedFiles,
  formatEnvSource,
  describeEnvKey,
  resetLoadedEnvCache,
} from '../src/lib/env-loader.mjs';

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

function writeDotEnv(dir, content) {
  fsSync.mkdirSync(dir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(dir, '.env'), content, 'utf8');
}

const MISSING = '\x00__missing__\x00';

/** Roda fn isolando process.env, PRISMANAGE_ROOT e PRISMANAGE_CLI_ROOT. */
function withIsolatedEnv(keys, fn) {
  const prev = {};
  for (const k of keys) {
    prev[k] = Object.prototype.hasOwnProperty.call(process.env, k)
      ? process.env[k]
      : MISSING;
    delete process.env[k];
  }
  const prevRoot = process.env.PRISMANAGE_ROOT;
  const prevCliRoot = process.env.PRISMANAGE_CLI_ROOT;
  resetLoadedEnvCache();
  try {
    return fn();
  } finally {
    for (const k of keys) {
      if (prev[k] === MISSING) delete process.env[k];
      else process.env[k] = prev[k];
    }
    if (prevRoot === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = prevRoot;
    if (prevCliRoot === undefined) delete process.env.PRISMANAGE_CLI_ROOT;
    else process.env.PRISMANAGE_CLI_ROOT = prevCliRoot;
    resetLoadedEnvCache();
  }
}

// ─── readDotEnv ──────────────────────────────────────────────────────────────

test('readDotEnv: parse básico KEY=VALUE', () => {
  const dir = tmpDir('env-parse-');
  try {
    writeDotEnv(dir, 'FOO=bar\nBAZ=qux\n');
    const env = readDotEnv(dir);
    assert.equal(env.FOO, 'bar');
    assert.equal(env.BAZ, 'qux');
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readDotEnv: ignora linhas em branco e comentários', () => {
  const dir = tmpDir('env-comments-');
  try {
    writeDotEnv(dir, '# comentário\n\nFOO=bar\n  # outro comentário\n');
    const env = readDotEnv(dir);
    assert.equal(env.FOO, 'bar');
    assert.equal(Object.keys(env).length, 1);
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readDotEnv: remove aspas simples/duplas externas', () => {
  const dir = tmpDir('env-quotes-');
  try {
    writeDotEnv(dir, 'A="valor"\nB=\'valor\'\nC="com espaço"\n');
    const env = readDotEnv(dir);
    assert.equal(env.A, 'valor');
    assert.equal(env.B, 'valor');
    assert.equal(env.C, 'com espaço');
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readDotEnv: retorna objeto vazio quando .env não existe', () => {
  const dir = tmpDir('env-missing-');
  try {
    assert.deepEqual(readDotEnv(dir), {});
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readDotEnv: não inclui chaves com valor vazio', () => {
  const dir = tmpDir('env-empty-');
  try {
    writeDotEnv(dir, 'A=\nB=  \nC=valor\n');
    const env = readDotEnv(dir);
    assert.equal(env.A, '');
    assert.equal(env.B, '');
    assert.equal(env.C, 'valor');
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readDotEnv: comentário inline é removido (KEY=value # comment)', () => {
  const dir = tmpDir('env-inline-comment-');
  try {
    writeDotEnv(dir, 'KEY=value # comment\nOUTRA=ok\n');
    const env = readDotEnv(dir);
    assert.equal(env.KEY, 'value');
    assert.equal(env.OUTRA, 'ok');
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readDotEnv: # dentro de aspas duplas NÃO é comentário', () => {
  const dir = tmpDir('env-quoted-hash-');
  try {
    writeDotEnv(dir, 'KEY="value # not comment"\n');
    const env = readDotEnv(dir);
    assert.equal(env.KEY, 'value # not comment');
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readDotEnv: # dentro de aspas simples NÃO é comentário', () => {
  const dir = tmpDir('env-quoted-hash-single-');
  try {
    writeDotEnv(dir, "KEY='value # not comment'\n");
    const env = readDotEnv(dir);
    assert.equal(env.KEY, 'value # not comment');
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readDotEnv: comentário inline com valor entre aspas', () => {
  const dir = tmpDir('env-quoted-inline-');
  try {
    writeDotEnv(dir, 'KEY="valor" # comment\n');
    const env = readDotEnv(dir);
    assert.equal(env.KEY, 'valor');
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('readDotEnv: espaços internos em valores aspas são preservados (sem trim)', () => {
  const dir = tmpDir('env-quoted-pad-');
  try {
    writeDotEnv(dir, 'A="  valor  "\nB=\'  valor  \'\n');
    const env = readDotEnv(dir);
    assert.equal(env.A, '  valor  ');
    assert.equal(env.B, '  valor  ');
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── loadEnvHierarchy: prioridade ────────────────────────────────────────────

test('loadEnvHierarchy: shell vence cli-global e projeto', () => {
  const globalDir = tmpDir('env-hier-global-');
  const projectDir = tmpDir('env-hier-project-');
  try {
    writeDotEnv(globalDir, 'ZAI_API_KEY=global-value\n');
    writeDotEnv(projectDir, 'ZAI_API_KEY=project-value\n');

    withIsolatedEnv(['ZAI_API_KEY'], () => {
      process.env.PRISMANAGE_CLI_ROOT = globalDir;
      process.env.PRISMANAGE_ROOT = projectDir;
      process.env.ZAI_API_KEY = 'shell-value';

      const { env, sources } = loadEnvHierarchy(projectDir);
      assert.equal(env.ZAI_API_KEY, 'shell-value');
      assert.equal(sources.ZAI_API_KEY, ENV_SOURCES.PROCESS);
      assert.equal(process.env.ZAI_API_KEY, 'shell-value');
    });
  } finally {
    fsSync.rmSync(globalDir, { recursive: true, force: true });
    fsSync.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('loadEnvHierarchy: cli-global vence projeto', () => {
  const globalDir = tmpDir('env-hier-global-');
  const projectDir = tmpDir('env-hier-project-');
  try {
    writeDotEnv(globalDir, 'ZAI_API_KEY=global-value\n');
    writeDotEnv(projectDir, 'ZAI_API_KEY=project-value\n');

    withIsolatedEnv(['ZAI_API_KEY'], () => {
      process.env.PRISMANAGE_CLI_ROOT = globalDir;
      process.env.PRISMANAGE_ROOT = projectDir;

      const { env, sources } = loadEnvHierarchy(projectDir);
      assert.equal(env.ZAI_API_KEY, 'global-value');
      assert.equal(sources.ZAI_API_KEY, ENV_SOURCES.CLI_GLOBAL);
      assert.equal(process.env.ZAI_API_KEY, 'global-value');
    });
  } finally {
    fsSync.rmSync(globalDir, { recursive: true, force: true });
    fsSync.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('loadEnvHierarchy: projeto é fallback quando não há global', () => {
  const globalDir = tmpDir('env-hier-global-empty-');
  const projectDir = tmpDir('env-hier-project-');
  try {
    writeDotEnv(globalDir, '# vazio\n');
    writeDotEnv(projectDir, 'ZAI_API_KEY=project-value\n');

    withIsolatedEnv(['ZAI_API_KEY'], () => {
      process.env.PRISMANAGE_CLI_ROOT = globalDir;
      process.env.PRISMANAGE_ROOT = projectDir;

      const { env, sources } = loadEnvHierarchy(projectDir);
      assert.equal(env.ZAI_API_KEY, 'project-value');
      assert.equal(sources.ZAI_API_KEY, ENV_SOURCES.PROJECT);
      assert.equal(process.env.ZAI_API_KEY, 'project-value');
    });
  } finally {
    fsSync.rmSync(globalDir, { recursive: true, force: true });
    fsSync.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('loadEnvHierarchy: camadas preenchem chaves distintas', () => {
  const globalDir = tmpDir('env-hier-global-');
  const projectDir = tmpDir('env-hier-project-');
  try {
    writeDotEnv(globalDir, 'KIMI_API_KEY=global-kimi\n');
    writeDotEnv(projectDir, 'OPENAI_API_KEY=project-openai\n');

    withIsolatedEnv(['KIMI_API_KEY', 'OPENAI_API_KEY'], () => {
      process.env.PRISMANAGE_CLI_ROOT = globalDir;
      process.env.PRISMANAGE_ROOT = projectDir;

      const { env, sources } = loadEnvHierarchy(projectDir);
      assert.equal(env.KIMI_API_KEY, 'global-kimi');
      assert.equal(sources.KIMI_API_KEY, ENV_SOURCES.CLI_GLOBAL);
      assert.equal(env.OPENAI_API_KEY, 'project-openai');
      assert.equal(sources.OPENAI_API_KEY, ENV_SOURCES.PROJECT);
    });
  } finally {
    fsSync.rmSync(globalDir, { recursive: true, force: true });
    fsSync.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('loadEnvHierarchy: process.env vazio não quebra', () => {
  const globalDir = tmpDir('env-hier-global-empty-');
  const projectDir = tmpDir('env-hier-empty-');
  try {
    writeDotEnv(globalDir, '# vazio\n');
    writeDotEnv(projectDir, 'ZAI_API_KEY=project-value\n');

    const keysToIsolate = Object.keys(process.env).filter((k) => !/^PRISMANAGE_/.test(k));
    withIsolatedEnv(keysToIsolate, () => {
      process.env.PRISMANAGE_CLI_ROOT = globalDir;
      process.env.PRISMANAGE_ROOT = projectDir;

      const { env, sources } = loadEnvHierarchy(projectDir);
      assert.equal(env.ZAI_API_KEY, 'project-value');
      assert.equal(sources.ZAI_API_KEY, ENV_SOURCES.PROJECT);
    });
  } finally {
    fsSync.rmSync(globalDir, { recursive: true, force: true });
    fsSync.rmSync(projectDir, { recursive: true, force: true });
  }
});

// ─── cache / helpers ─────────────────────────────────────────────────────────

test('getLoadedSources/getLoadedFiles refletem a última carga', () => {
  const globalDir = tmpDir('env-cache-global-');
  const projectDir = tmpDir('env-cache-project-');
  try {
    writeDotEnv(globalDir, 'ZAI_API_KEY=global-value\n');
    writeDotEnv(projectDir, 'OPENAI_API_KEY=project-openai\n');

    withIsolatedEnv(['ZAI_API_KEY', 'OPENAI_API_KEY'], () => {
      process.env.PRISMANAGE_CLI_ROOT = globalDir;
      process.env.PRISMANAGE_ROOT = projectDir;

      loadEnvHierarchy(projectDir);
      assert.equal(getLoadedSources().ZAI_API_KEY, ENV_SOURCES.CLI_GLOBAL);
      assert.equal(getLoadedSources().OPENAI_API_KEY, ENV_SOURCES.PROJECT);
      assert.equal(getLoadedFiles().cliGlobal, nodePath.join(globalDir, '.env'));
      assert.equal(getLoadedFiles().project, nodePath.join(projectDir, '.env'));
    });
  } finally {
    fsSync.rmSync(globalDir, { recursive: true, force: true });
    fsSync.rmSync(projectDir, { recursive: true, force: true });
  }
});

test('formatEnvSource traduz códigos para rótulos amigáveis', () => {
  assert.equal(formatEnvSource(ENV_SOURCES.PROCESS), 'shell/env');
  assert.equal(formatEnvSource(ENV_SOURCES.CLI_GLOBAL), '.env global do prismanage');
  assert.equal(formatEnvSource(ENV_SOURCES.PROJECT), '.env do projeto');
  assert.equal(formatEnvSource(null), 'ausente');
  assert.equal(formatEnvSource('desconhecido'), 'ausente');
});

test('describeEnvKey retorna present/source sem expor valor', () => {
  assert.deepEqual(describeEnvKey('ZAI_API_KEY', { ZAI_API_KEY: ENV_SOURCES.CLI_GLOBAL }), {
    present: true,
    source: '.env global do prismanage',
  });
  assert.deepEqual(describeEnvKey('FALTANTE', {}), {
    present: false,
    source: 'ausente',
  });
});

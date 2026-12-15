/**
 * test/check-settings-provider-env.test.mjs — lib/tokens.mjs::checkSettingsProviderEnv()
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import { checkSettingsProviderEnv } from '../src/lib/tokens.mjs';

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

function settingsPath(dir) {
  return nodePath.join(dir, '.claude', 'settings.json');
}

function writeSettings(dir, content) {
  const path = settingsPath(dir);
  fsSync.mkdirSync(nodePath.dirname(path), { recursive: true });
  const raw = typeof content === 'string' ? content : JSON.stringify(content);
  fsSync.writeFileSync(path, raw, 'utf8');
  return raw;
}

test('checkSettingsProviderEnv: (a) BASE_URL aliyuncs sem SONNET — ok:false, cita qwen e fix do settings.json', () => {
  const dir = tmpDir('cspe-aliyuncs-');
  try {
    writeSettings(dir, {
      env: { ANTHROPIC_BASE_URL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' },
    });
    const result = checkSettingsProviderEnv(dir, {});
    assert.equal(result.name, 'settings:provider-env');
    assert.equal(result.ok, false);
    assert.ok(result.detail.includes('qwen'));
    assert.ok(result.fix.includes('settings.json'));
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSettingsProviderEnv: (b) com SONNET — ok:true', () => {
  const dir = tmpDir('cspe-sonnet-');
  try {
    writeSettings(dir, {
      env: {
        ANTHROPIC_BASE_URL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
        ANTHROPIC_DEFAULT_SONNET_MODEL: 'qwen3-coder-plus',
      },
    });
    const result = checkSettingsProviderEnv(dir, {});
    assert.equal(result.ok, true);
    assert.ok(result.detail.includes('ANTHROPIC_DEFAULT_SONNET_MODEL'));
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSettingsProviderEnv: (c) sem SONNET e sem BASE_URL — ok:true, optional:true (warn)', () => {
  const dir = tmpDir('cspe-none-');
  try {
    writeSettings(dir, { env: {} });
    const result = checkSettingsProviderEnv(dir, {});
    assert.equal(result.ok, true);
    assert.equal(result.optional, true);
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSettingsProviderEnv: (d) settings.json ausente — ok:true, optional:true (pulado)', () => {
  const dir = tmpDir('cspe-missing-');
  try {
    const result = checkSettingsProviderEnv(dir, {});
    assert.equal(result.ok, true);
    assert.equal(result.optional, true);
    assert.ok(result.detail.includes('pulado'));
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSettingsProviderEnv: (e) BASE_URL só no env injetado (2º parâmetro) — ok:false detectado', () => {
  const dir = tmpDir('cspe-env-baseurl-');
  try {
    writeSettings(dir, { env: {} });
    const result = checkSettingsProviderEnv(dir, { ANTHROPIC_BASE_URL: 'https://api.openai.com/v1' });
    assert.equal(result.ok, false);
    assert.ok(result.detail.includes('openai'));
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSettingsProviderEnv: (f) JSON inválido — ok:false', () => {
  const dir = tmpDir('cspe-invalid-');
  try {
    writeSettings(dir, '{ invalido');
    const result = checkSettingsProviderEnv(dir, {});
    assert.equal(result.ok, false);
    assert.ok(result.detail.includes('ilegível ou inválido'));
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSettingsProviderEnv: SONNET só-espaços + BASE_URL válida no settings — ok:false (provider detectado)', () => {
  const dir = tmpDir('cspe-sonnet-ws-');
  try {
    writeSettings(dir, {
      env: {
        ANTHROPIC_BASE_URL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
        ANTHROPIC_DEFAULT_SONNET_MODEL: '   ',
      },
    });
    const result = checkSettingsProviderEnv(dir, {});
    assert.equal(result.ok, false);
    assert.ok(result.detail.includes('qwen'));
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSettingsProviderEnv: BASE_URL só-espaços (settings+env) sem SONNET — warn optional, não broken', () => {
  const dir = tmpDir('cspe-baseurl-ws-');
  try {
    writeSettings(dir, {
      env: { ANTHROPIC_BASE_URL: '   ' },
    });
    const result = checkSettingsProviderEnv(dir, { ANTHROPIC_BASE_URL: '   ' });
    assert.equal(result.ok, true);
    assert.equal(result.optional, true);
    assert.ok(result.detail.includes('sem provider env'));
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSettingsProviderEnv: root undefined — não lança, retorna pulado', () => {
  const result = checkSettingsProviderEnv(undefined, {});
  assert.equal(result.name, 'settings:provider-env');
  assert.equal(result.ok, true);
  assert.equal(result.optional, true);
  assert.equal(result.detail, 'settings.json ausente — check de provider env pulado');
});

test('checkSettingsProviderEnv: read-only — conteúdo do settings.json intacto após a chamada', () => {
  const dir = tmpDir('cspe-readonly-');
  try {
    const raw = writeSettings(dir, {
      env: { ANTHROPIC_BASE_URL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' },
    });
    checkSettingsProviderEnv(dir, {});
    assert.equal(fsSync.readFileSync(settingsPath(dir), 'utf8'), raw);
  } finally {
    fsSync.rmSync(dir, { recursive: true, force: true });
  }
});

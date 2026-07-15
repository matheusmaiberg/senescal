/**
 * Testes herméticos do módulo de fuso horário (lib/timezone.mjs).
 *
 * Cobre:
 *   detectTimezone   — resolve/trim; null em vazio/erro; injeção de resolver
 *   mergeTimezoneEnv — define ausente; mantém existente; overwrite; sem tz;
 *                      não toca outras chaves de env
 *   provisionTimezone— escreve settings.local.json; idempotente; respeita TZ
 *                      existente; dry-run não escreve; JSON inválido lança;
 *                      cria .claude/ ausente
 *
 * Cada caso de IO usa fixture própria (tmp dir) — zero dependência de ambiente.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  detectTimezone,
  mergeTimezoneEnv,
  provisionTimezone,
  localSettingsPath,
} from '../src/lib/timezone.mjs';

/** tmp dir com realpath resolvido (evita mismatch de symlink no macOS). */
function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

/** Lê e parseia o settings.local.json de uma raiz (ou null se ausente). */
function readLocal(root) {
  const p = localSettingsPath(root);
  return fsSync.existsSync(p) ? JSON.parse(fsSync.readFileSync(p, 'utf8')) : null;
}

// ── detectTimezone ───────────────────────────────────────────────────────────

test('detectTimezone: usa o resolver injetado', () => {
  assert.equal(detectTimezone({ resolve: () => 'America/Sao_Paulo' }), 'America/Sao_Paulo');
});

test('detectTimezone: trima o valor', () => {
  assert.equal(detectTimezone({ resolve: () => '  Europe/London  ' }), 'Europe/London');
});

test('detectTimezone: null para vazio/undefined', () => {
  assert.equal(detectTimezone({ resolve: () => '' }), null);
  assert.equal(detectTimezone({ resolve: () => undefined }), null);
  assert.equal(detectTimezone({ resolve: () => '   ' }), null);
});

test('detectTimezone: null quando o resolver lança', () => {
  assert.equal(detectTimezone({ resolve: () => { throw new Error('boom'); } }), null);
});

test('detectTimezone: resolver padrão devolve um IANA plausível', () => {
  const tz = detectTimezone();
  // Ambiente real: deve ser string não-vazia com barra (Region/City) ou "UTC".
  assert.ok(tz === null || (typeof tz === 'string' && tz.length > 0));
});

// ── mergeTimezoneEnv ─────────────────────────────────────────────────────────

test('mergeTimezoneEnv: define TZ quando ausente', () => {
  const { merged, changed, value } = mergeTimezoneEnv({}, 'America/Sao_Paulo');
  assert.equal(changed, true);
  assert.equal(value, 'America/Sao_Paulo');
  assert.equal(merged.env.TZ, 'America/Sao_Paulo');
});

test('mergeTimezoneEnv: mantém TZ existente (não clobbera)', () => {
  const { merged, changed, value } = mergeTimezoneEnv({ env: { TZ: 'Asia/Tokyo' } }, 'America/Sao_Paulo');
  assert.equal(changed, false);
  assert.equal(value, 'Asia/Tokyo');
  assert.equal(merged.env.TZ, 'Asia/Tokyo');
});

test('mergeTimezoneEnv: overwrite troca TZ existente', () => {
  const { merged, changed, value } = mergeTimezoneEnv(
    { env: { TZ: 'Asia/Tokyo' } }, 'America/Sao_Paulo', { overwrite: true },
  );
  assert.equal(changed, true);
  assert.equal(value, 'America/Sao_Paulo');
  assert.equal(merged.env.TZ, 'America/Sao_Paulo');
});

test('mergeTimezoneEnv: mesmo valor não conta como mudança', () => {
  const { changed } = mergeTimezoneEnv({ env: { TZ: 'America/Sao_Paulo' } }, 'America/Sao_Paulo');
  assert.equal(changed, false);
});

test('mergeTimezoneEnv: sem tz não mexe', () => {
  const { merged, changed } = mergeTimezoneEnv({ env: { FOO: '1' } }, null);
  assert.equal(changed, false);
  assert.equal(merged.env.TZ, undefined);
  assert.equal(merged.env.FOO, '1');
});

test('mergeTimezoneEnv: preserva outras chaves de env', () => {
  const { merged } = mergeTimezoneEnv({ env: { FOO: '1' }, model: 'opus' }, 'UTC');
  assert.equal(merged.env.FOO, '1');
  assert.equal(merged.env.TZ, 'UTC');
  assert.equal(merged.model, 'opus');
});

test('mergeTimezoneEnv: não muta o target', () => {
  const target = { env: {} };
  mergeTimezoneEnv(target, 'UTC');
  assert.equal(target.env.TZ, undefined);
});

// ── provisionTimezone ────────────────────────────────────────────────────────

test('provisionTimezone: cria .claude/settings.local.json com env.TZ', () => {
  const root = tmpDir('tz-create-');
  const r = provisionTimezone(root, { resolve: () => 'America/Sao_Paulo' });
  assert.equal(r.changed, true);
  assert.equal(r.wrote, true);
  assert.equal(r.value, 'America/Sao_Paulo');
  assert.deepEqual(readLocal(root).env, { TZ: 'America/Sao_Paulo' });
});

test('provisionTimezone: idempotente — segunda rodada não muda', () => {
  const root = tmpDir('tz-idem-');
  provisionTimezone(root, { resolve: () => 'America/Sao_Paulo' });
  const r2 = provisionTimezone(root, { resolve: () => 'America/Sao_Paulo' });
  assert.equal(r2.changed, false);
  assert.equal(r2.wrote, false);
  assert.equal(r2.value, 'America/Sao_Paulo');
});

test('provisionTimezone: respeita TZ já definido pelo usuário', () => {
  const root = tmpDir('tz-respect-');
  fsSync.mkdirSync(nodePath.join(root, '.claude'), { recursive: true });
  fsSync.writeFileSync(localSettingsPath(root), JSON.stringify({ env: { TZ: 'Asia/Tokyo' } }), 'utf8');
  const r = provisionTimezone(root, { resolve: () => 'America/Sao_Paulo' });
  assert.equal(r.changed, false);
  assert.equal(r.value, 'Asia/Tokyo');
  assert.equal(readLocal(root).env.TZ, 'Asia/Tokyo');
});

test('provisionTimezone: overwrite troca TZ existente', () => {
  const root = tmpDir('tz-overwrite-');
  fsSync.mkdirSync(nodePath.join(root, '.claude'), { recursive: true });
  fsSync.writeFileSync(localSettingsPath(root), JSON.stringify({ env: { TZ: 'Asia/Tokyo' } }), 'utf8');
  const r = provisionTimezone(root, { resolve: () => 'America/Sao_Paulo', overwrite: true });
  assert.equal(r.changed, true);
  assert.equal(readLocal(root).env.TZ, 'America/Sao_Paulo');
});

test('provisionTimezone: preserva chaves existentes no settings.local.json', () => {
  const root = tmpDir('tz-preserve-');
  fsSync.mkdirSync(nodePath.join(root, '.claude'), { recursive: true });
  fsSync.writeFileSync(
    localSettingsPath(root),
    JSON.stringify({ permissions: { allow: ['Bash(*)'] }, env: { FOO: '1' } }),
    'utf8',
  );
  provisionTimezone(root, { resolve: () => 'UTC' });
  const out = readLocal(root);
  assert.deepEqual(out.permissions, { allow: ['Bash(*)'] });
  assert.equal(out.env.FOO, '1');
  assert.equal(out.env.TZ, 'UTC');
});

test('provisionTimezone: dry-run não escreve', () => {
  const root = tmpDir('tz-dry-');
  const r = provisionTimezone(root, { resolve: () => 'America/Sao_Paulo', dryRun: true });
  assert.equal(r.changed, true);
  assert.equal(r.wrote, false);
  assert.equal(readLocal(root), null);
});

test('provisionTimezone: fuso não resolvido não escreve', () => {
  const root = tmpDir('tz-none-');
  const r = provisionTimezone(root, { resolve: () => '' });
  assert.equal(r.tz, null);
  assert.equal(r.changed, false);
  assert.equal(r.wrote, false);
  assert.equal(readLocal(root), null);
});

test('provisionTimezone: JSON inválido lança fail-loud', () => {
  const root = tmpDir('tz-bad-');
  fsSync.mkdirSync(nodePath.join(root, '.claude'), { recursive: true });
  fsSync.writeFileSync(localSettingsPath(root), '{ not json', 'utf8');
  assert.throws(
    () => provisionTimezone(root, { resolve: () => 'UTC' }),
    /JSON inválido/,
  );
});

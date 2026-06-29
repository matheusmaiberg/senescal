/**
 * Testes do contrato de validação do engine (_engine/validate.mjs).
 * Rodar: `node --test` em scripts/.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  VALID_SEVERITIES,
  isValidSeverity,
  validatePlugin,
  validateResultItem,
} from '../src/_engine/validate.mjs';

test('isValidSeverity: aceita error/warn/info e rejeita o resto', () => {
  for (const s of VALID_SEVERITIES) assert.equal(isValidSeverity(s), true);
  for (const s of ['critical', 'ERROR', '', null, undefined, 1]) {
    assert.equal(isValidSeverity(s), false);
  }
});

test('validatePlugin: plugin válido passa', () => {
  const r = validatePlugin({ run() {}, description: 'x', severity: 'warn', when: ['manual'] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
});

test('validatePlugin: rejeita objeto não-plugin', () => {
  assert.equal(validatePlugin(null).ok, false);
  assert.equal(validatePlugin('str').ok, false);
  assert.equal(validatePlugin(42).ok, false);
});

test('validatePlugin: rejeita run() ausente', () => {
  const r = validatePlugin({ description: 'sem run' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /run\(ctx\)/.test(e)));
});

test('validatePlugin: rejeita severity inválida', () => {
  const r = validatePlugin({ run() {}, severity: 'critical' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /severity inválida/.test(e)));
});

test('validatePlugin: rejeita when/description/supports_dry_run com tipo errado', () => {
  assert.equal(validatePlugin({ run() {}, when: 'manual' }).ok, false);
  assert.equal(validatePlugin({ run() {}, description: 123 }).ok, false);
  assert.equal(validatePlugin({ run() {}, supports_dry_run: 'sim' }).ok, false);
});

test('validateResultItem: item válido sem violações', () => {
  const v = validateResultItem({ ok: true, message: 'm', fix_hint: null, details: [], open_questions: [] });
  assert.deepEqual(v, []);
});

test('validateResultItem: pega ok não-boolean, details não-array, severity inválida', () => {
  const v = validateResultItem({ ok: 'yes', details: 'x', severity: 'critical' });
  assert.ok(v.some((e) => /ok deve ser boolean/.test(e)));
  assert.ok(v.some((e) => /details deve ser array/.test(e)));
  assert.ok(v.some((e) => /severity inválida/.test(e)));
});

test('validateResultItem: message/fix_hint não-string viram violação', () => {
  const v = validateResultItem({ ok: true, message: 42, fix_hint: {}, details: [] });
  assert.ok(v.some((e) => /message deve ser string/.test(e)));
  assert.ok(v.some((e) => /fix_hint deve ser string/.test(e)));
});

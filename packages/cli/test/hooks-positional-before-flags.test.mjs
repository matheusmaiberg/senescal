/**
 * test/hooks-positional-before-flags.test.mjs — Testes da rule positional-before-flags (#405)
 *
 * Cobre a matriz do playbook:
 * - bloqueia número logo após flag booleana conhecida (--admin 203, --force 42)
 * - permite posicional antes da flag (203 --admin), flag sozinha (--dry-run),
 *   número sozinho (203), flag numérica legítima (--limit 203), forma `--flag=valor`
 * - permite literal entre aspas e comando não-senescal (fail-open)
 * - meta priority 140; config.json (template) espelha o default da rule
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  meta,
  findPositionalAfterBooleanFlag,
  matches,
  execute,
  DEFAULT_BOOLEAN_FLAGS,
} from '../templates/claude/hooks/rules/positional-before-flags.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_CONFIG = path.join(
  TEST_DIR, '..', 'templates', 'claude', 'hooks', 'config.json',
);

function bashInput(command) {
  return { tool_name: 'Bash', tool_input: { command } };
}

const CMD = (args) => `senescal github sync done ${args}`;

// ── findPositionalAfterBooleanFlag (decisão pura) ────────────────────────────

test('find: BLOQUEIA --admin 203 (flag booleana antes do número)', () => {
  assert.deepEqual(findPositionalAfterBooleanFlag(CMD('--admin 203')), { flag: '--admin', value: '203' });
});

test('find: BLOQUEIA --force 42', () => {
  assert.deepEqual(findPositionalAfterBooleanFlag(CMD('--force 42')), { flag: '--force', value: '42' });
});

test('find: BLOQUEIA na forma node senescal.mjs', () => {
  assert.deepEqual(
    findPositionalAfterBooleanFlag('node packages/cli/bin/senescal.mjs github sync done --admin 203'),
    { flag: '--admin', value: '203' },
  );
});

test('find: PERMITE 203 --admin (posicional antes da flag)', () => {
  assert.equal(findPositionalAfterBooleanFlag(CMD('203 --admin')), null);
});

test('find: PERMITE --dry-run sozinha (sem número depois)', () => {
  assert.equal(findPositionalAfterBooleanFlag(CMD('--dry-run')), null);
});

test('find: PERMITE 203 sozinho', () => {
  assert.equal(findPositionalAfterBooleanFlag(CMD('203')), null);
});

test('find: PERMITE --limit 203 (flag numérica legítima fora da lista)', () => {
  assert.equal(findPositionalAfterBooleanFlag(CMD('--limit 203')), null);
});

test('find: PERMITE --admin=203 (forma = nunca casa)', () => {
  assert.equal(findPositionalAfterBooleanFlag(CMD('--admin=203')), null);
});

test('find: PERMITE literal entre aspas ("echo \'--admin 203\'")', () => {
  assert.equal(findPositionalAfterBooleanFlag("echo '--admin 203'"), null);
});

test('find: PERMITE comando não-senescal (foo --admin 203)', () => {
  assert.equal(findPositionalAfterBooleanFlag('foo --admin 203'), null);
});

// ── matches ──────────────────────────────────────────────────────────────────

test('matches: Bash + --admin 203 → true; demais formas da matriz → false', () => {
  assert.equal(matches(bashInput(CMD('--admin 203'))), true);
  assert.equal(matches(bashInput(CMD('203 --admin'))), false);
  assert.equal(matches(bashInput(CMD('--dry-run'))), false);
  assert.equal(matches(bashInput(CMD('203'))), false);
  assert.equal(matches(bashInput(CMD('--limit 203'))), false);
  assert.equal(matches(bashInput(CMD('--admin=203'))), false);
  assert.equal(matches(bashInput("echo '--admin 203'")), false);
  assert.equal(matches(bashInput('foo --admin 203')), false);
});

test('matches: tool != Bash → false', () => {
  assert.equal(
    matches({ tool_name: 'Read', tool_input: { command: CMD('--admin 203') } }),
    false,
  );
});

// ── execute (deny no molde das vizinhas) ─────────────────────────────────────

test('execute: --admin 203 → deny com mensagem específica (número, flag, forma correta)', () => {
  const out = execute(bashInput(CMD('--admin 203')), { rule: {}, cwd: process.cwd() });
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  const reason = out.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /número '203'/);
  assert.match(reason, /flag booleana '--admin'/);
  assert.match(reason, /senescal \.\.\. 203 --admin \(posicional antes da flag\)/);
});

test('execute: formas permitidas → null (fail-open)', () => {
  for (const args of ['203 --admin', '--dry-run', '203', '--limit 203', '--admin=203']) {
    assert.equal(execute(bashInput(CMD(args)), { rule: {} }), null, args);
  }
  assert.equal(execute(bashInput("echo '--admin 203'"), { rule: {} }), null);
  assert.equal(execute(bashInput('foo --admin 203'), { rule: {} }), null);
});

test('execute: rule.message do config faz override da mensagem', () => {
  const out = execute(bashInput(CMD('--admin 203')), { rule: { message: 'mensagem customizada' } });
  assert.equal(out.hookSpecificOutput.permissionDecisionReason, 'mensagem customizada');
});

test('execute: rule.booleanFlags presente substitui o default', () => {
  const rule = { booleanFlags: ['--custom'] };
  assert.ok(execute(bashInput(CMD('--custom 7')), { rule }));
  assert.equal(execute(bashInput(CMD('--admin 203')), { rule }), null);
});

// ── meta + config ────────────────────────────────────────────────────────────

test('meta: name/events/priority 140 (acima do senescal-lock)', () => {
  assert.deepEqual(meta, { name: 'positional-before-flags', events: ['PreToolUse'], priority: 140 });
});

test('default: espelha BOOLEAN_FLAGS de src/lib/args.mjs, sem numéricas legítimas', () => {
  for (const numeric of ['--limit', '--days', '--page', '--cycle', '--timeout']) {
    assert.ok(!DEFAULT_BOOLEAN_FLAGS.includes(numeric), `${numeric} não deve estar no default`);
  }
  for (const flag of ['--admin', '--force', '--dry-run', '--json', '--overwrite', '--no-close', '--no-sync']) {
    assert.ok(DEFAULT_BOOLEAN_FLAGS.includes(flag), `${flag} deveria estar no default`);
  }
});

test('config.json template: entrada positional-before-flags espelha o default', () => {
  const cfg = JSON.parse(fs.readFileSync(TEMPLATE_CONFIG, 'utf8'));
  const entry = cfg.rules['positional-before-flags'];
  assert.equal(entry.enabled, true);
  assert.equal(entry.priority, 140);
  assert.deepEqual(entry.booleanFlags, [...DEFAULT_BOOLEAN_FLAGS]);
});

/**
 * test/hooks-issue-state-check.test.mjs — Testes da rule issue-state-check
 *
 * Cobre:
 * - Extração de número da issue de comandos prismanage sync start/state
 * - Detecção de matches() para os comandos relevantes
 * - Fail-open: comandos não relevantes não disparam
 * - Aceita tanto `<N>` quanto `#<N>` como referência de issue
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractIssueNumber, matches } from '../templates/claude/hooks/rules/issue-state-check.mjs';

// ── extractIssueNumber ──────────────────────────────────────────────────────

test('extractIssueNumber: sync start <N>', () => {
  assert.equal(extractIssueNumber('prismanage github sync start 402'), '402');
});

test('extractIssueNumber: sync start #<N>', () => {
  assert.equal(extractIssueNumber('prismanage github sync start #402'), '402');
});

test('extractIssueNumber: sync state <N> <estado>', () => {
  assert.equal(
    extractIssueNumber('prismanage github sync state 402 implementing'),
    '402'
  );
});

test('extractIssueNumber: sync state #<N> <estado>', () => {
  assert.equal(
    extractIssueNumber('prismanage github sync state #402 review'),
    '402'
  );
});

test('extractIssueNumber: ignora sync pr (substring, não número)', () => {
  assert.equal(
    extractIssueNumber('prismanage github sync pr regras de negocio'),
    null
  );
});

test('extractIssueNumber: ignora sync done (não tem número)', () => {
  assert.equal(extractIssueNumber('prismanage github sync done'), null);
});

test('extractIssueNumber: ignora comandos não-prismanage', () => {
  assert.equal(extractIssueNumber('gh issue view 402 --json state'), null);
});

test('extractIssueNumber: ignora prismanage sem sync', () => {
  assert.equal(extractIssueNumber('prismanage github check context'), null);
});

test('extractIssueNumber: ignora args não-numéricos', () => {
  assert.equal(
    extractIssueNumber('prismanage github sync start minha-branch'),
    null
  );
});

test('extractIssueNumber: node /path/prismanage.mjs github sync start <N>', () => {
  assert.equal(
    extractIssueNumber('node packages/cli/bin/prismanage.mjs github sync start 402'),
    '402'
  );
});

test('extractIssueNumber: pnpm exec prismanage github sync start <N>', () => {
  assert.equal(
    extractIssueNumber('pnpm exec prismanage github sync start 402'),
    '402'
  );
});

// ── matches ─────────────────────────────────────────────────────────────────

test('matches: Bash + sync start → true', () => {
  assert.equal(
    matches({
      tool_name: 'Bash',
      tool_input: { command: 'prismanage github sync start 402' },
    }),
    true
  );
});

test('matches: Bash + sync state → true', () => {
  assert.equal(
    matches({
      tool_name: 'Bash',
      tool_input: { command: 'prismanage github sync state 402 implementing' },
    }),
    true
  );
});

test('matches: Bash + sync pr → false (substring, não número)', () => {
  assert.equal(
    matches({
      tool_name: 'Bash',
      tool_input: { command: 'prismanage github sync pr regras de negocio' },
    }),
    false
  );
});

test('matches: Bash + sync done → false', () => {
  assert.equal(
    matches({
      tool_name: 'Bash',
      tool_input: { command: 'prismanage github sync done' },
    }),
    false
  );
});

test('matches: Bash + comando não-prismanage → false', () => {
  assert.equal(
    matches({
      tool_name: 'Bash',
      tool_input: { command: 'gh issue view 402 --json state' },
    }),
    false
  );
});

test('matches: tool != Bash → false', () => {
  assert.equal(
    matches({
      tool_name: 'Read',
      tool_input: { command: 'prismanage github sync start 402' },
    }),
    false
  );
});

test('matches: Bash + prismanage check context → false', () => {
  assert.equal(
    matches({
      tool_name: 'Bash',
      tool_input: { command: 'prismanage github check context' },
    }),
    false
  );
});

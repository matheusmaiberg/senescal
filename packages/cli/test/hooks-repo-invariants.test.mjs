/**
 * test/hooks-repo-invariants.test.mjs — Testes da rule repo-invariants (#404)
 *
 * Cobre a matriz do playbook:
 * - meta: nome, PreToolUse, priority 85
 * - classifyRepoInvariant: git add amplo (-A/-pA, '.', --all) bloqueia;
 *   git add arquivo permite; commit --no-verify/-n bloqueia; commit normal
 *   permite; push --force em master/main bloqueia (branch injetada);
 *   em feature ou sem branch (null/'') permite (fail-open)
 * - matches: Bash-only; push force entra no execute como match potencial
 *   mesmo sem branch (a branch só é resolvida no execute); literais entre
 *   aspas não bloqueiam
 * - execute: deny com a mensagem do invariante violado; override via
 *   rule.message quando houver; fail-open sem sessão determinável
 *
 * execute() dos ramos add/no-verify NÃO spawna o CLI (branch só é resolvida
 * p/ push force) — só classificação pura e matches são exercitados aqui.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  meta,
  classifyRepoInvariant,
  matches,
  execute,
} from '../templates/claude/hooks/rules/repo-invariants.mjs';

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

// ── meta ────────────────────────────────────────────────────────────────────

test('meta: name é repo-invariants', () => {
  assert.equal(meta.name, 'repo-invariants');
});

test('meta: events inclui PreToolUse e priority é 85', () => {
  assert.ok(meta.events.includes('PreToolUse'));
  assert.equal(meta.priority, 85);
});

// ── classifyRepoInvariant: git add amplo ────────────────────────────────────

test("classify: 'git add -A' → gitAddBroad", () => {
  assert.equal(classifyRepoInvariant('git add -A'), 'gitAddBroad');
});

test("classify: 'git add -pA' (cluster) → gitAddBroad", () => {
  assert.equal(classifyRepoInvariant('git add -pA'), 'gitAddBroad');
});

test("classify: \"git add .\" → gitAddBroad", () => {
  assert.equal(classifyRepoInvariant('git add .'), 'gitAddBroad');
});

test("classify: 'git add --all' → gitAddBroad", () => {
  assert.equal(classifyRepoInvariant('git add --all'), 'gitAddBroad');
});

test("classify: 'git add arquivo.txt' → null (permite)", () => {
  assert.equal(classifyRepoInvariant('git add arquivo.txt'), null);
});

test("classify: 'git add arquivo1 arquivo2' → null (permite)", () => {
  assert.equal(classifyRepoInvariant('git add arquivo1 arquivo2'), null);
});

// ── classifyRepoInvariant: --no-verify ──────────────────────────────────────

test("classify: 'git commit --no-verify' → noVerify", () => {
  assert.equal(classifyRepoInvariant('git commit --no-verify'), 'noVerify');
});

test("classify: 'git commit -n' → noVerify", () => {
  assert.equal(classifyRepoInvariant('git commit -n'), 'noVerify');
});

test("classify: 'git commit -an -m x' (cluster -n) → noVerify", () => {
  assert.equal(classifyRepoInvariant('git commit -an -m x'), 'noVerify');
});

test("classify: 'git commit -m x' → null (permite)", () => {
  assert.equal(classifyRepoInvariant('git commit -m x'), null);
});

test("classify: 'git commit' → null (permite)", () => {
  assert.equal(classifyRepoInvariant('git commit'), null);
});

// ── classifyRepoInvariant: force-push em master/main ────────────────────────

test("classify: 'git push --force' em master → forcePushMaster", () => {
  assert.equal(classifyRepoInvariant('git push --force', 'master'), 'forcePushMaster');
});

test("classify: 'git push -f' em main → forcePushMaster", () => {
  assert.equal(classifyRepoInvariant('git push -f', 'main'), 'forcePushMaster');
});

test("classify: 'git push --force-with-lease' em master → forcePushMaster", () => {
  assert.equal(classifyRepoInvariant('git push --force-with-lease', 'master'), 'forcePushMaster');
});

test("classify: 'git push --force' em branch feature → null (permite)", () => {
  assert.equal(classifyRepoInvariant('git push --force', 'feat/issue-404'), null);
});

test("classify: 'git push --force' sem branch (null) → null (fail-open)", () => {
  assert.equal(classifyRepoInvariant('git push --force', null), null);
});

test("classify: 'git push --force' sem branch ('') → null (fail-open)", () => {
  assert.equal(classifyRepoInvariant('git push --force', ''), null);
});

test("classify: 'git push origin master' (sem force, em master) → null", () => {
  assert.equal(classifyRepoInvariant('git push origin master', 'master'), null);
});

// ── classifyRepoInvariant: literais entre aspas / precedência ───────────────

test('classify: literal entre aspas não bloqueia (echo "git add -A")', () => {
  assert.equal(classifyRepoInvariant('echo "git add -A"'), null);
});

test('classify: flag dentro da mensagem do commit não bloqueia', () => {
  assert.equal(classifyRepoInvariant('git commit -m "fix --no-verify"'), null);
});

test('classify: precedência = 1º segmento violado (add antes de commit)', () => {
  assert.equal(
    classifyRepoInvariant('git add -A; git commit --no-verify'),
    'gitAddBroad',
  );
});

test('classify: precedência = 1º segmento violado (commit antes de add)', () => {
  assert.equal(
    classifyRepoInvariant('git commit --no-verify; git add -A'),
    'noVerify',
  );
});

// ── matches ─────────────────────────────────────────────────────────────────

test('matches: Bash com git add -A → true', () => {
  assert.equal(matches(bash('git add -A')), true);
});

test('matches: Bash com git add arquivo → false', () => {
  assert.equal(matches(bash('git add arquivo.txt')), false);
});

test('matches: não-Bash → false', () => {
  assert.equal(
    matches({ tool_name: 'Write', tool_input: { command: 'git add -A' } }),
    false,
  );
});

test('matches: git push --force → true (match potencial; branch decide no execute)', () => {
  assert.equal(matches(bash('git push --force')), true);
});

test('matches: git push normal → false', () => {
  assert.equal(matches(bash('git push origin feat'), { cwd: process.cwd() }), false);
});

test('matches: literal entre aspas → false', () => {
  assert.equal(matches(bash('echo "git add -A"')), false);
});

// ── execute ─────────────────────────────────────────────────────────────────

test('execute: git add -A → deny com a mensagem do invariante', () => {
  const out = execute(bash('git add -A'), { cwd: process.cwd() });
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(
    out.hookSpecificOutput.permissionDecisionReason,
    /git add <arquivo>/,
  );
  assert.match(
    out.hookSpecificOutput.permissionDecisionReason,
    /invariante repo/,
  );
});

test('execute: git commit --no-verify → deny com a mensagem do invariante', () => {
  const out = execute(bash('git commit --no-verify -m x'), { cwd: process.cwd() });
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(
    out.hookSpecificOutput.permissionDecisionReason,
    /--no-verify bypassa hooks de pre-commit/,
  );
});

test('execute: git add arquivo → null (permite, sem spawn)', () => {
  assert.equal(execute(bash('git add arquivo.txt'), { cwd: process.cwd() }), null);
});

test('execute: git commit normal → null (permite, sem spawn)', () => {
  assert.equal(execute(bash('git commit -m x'), { cwd: process.cwd() }), null);
});

test('execute: rule.message do config sobrescreve o deny quando presente', () => {
  const out = execute(bash('git add -A'), {
    cwd: process.cwd(),
    rule: { message: 'mensagem customizada do config' },
  });
  assert.equal(
    out.hookSpecificOutput.permissionDecisionReason,
    'mensagem customizada do config',
  );
});

test('execute: push --force sem sessão determinável → null (fail-open)', () => {
  const out = execute(bash('git push --force'), {
    cwd: 'C:/diretorio-inexistente-issue-404',
  });
  assert.equal(out, null);
});

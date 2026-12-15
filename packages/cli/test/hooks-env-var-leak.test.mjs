/**
 * test/hooks-env-var-leak.test.mjs — Testes da rule env-var-leak (#406)
 *
 * Cobre a matriz do playbook:
 * - bloqueia export/prefixo/env de var sensível (ANTHROPIC_API_KEY,
 *   CLOUDFLARE_API_TOKEN, GITHUB_TOKEN), inclusive valor entre aspas
 * - permite NODE_ENV/DEBUG, unset, export sem `=`, literal entre aspas
 * - tabela var→razão vem do config (sensitiveVars customizado bloqueia var nova)
 * - meta priority 180; config.json (template) espelha o default da rule
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  meta,
  findSensitiveEnvAssignment,
  matches,
  execute,
  DEFAULT_SENSITIVE_VARS,
} from '../templates/claude/hooks/rules/env-var-leak.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_CONFIG = path.join(
  TEST_DIR, '..', 'templates', 'claude', 'hooks', 'config.json',
);

function bashInput(command) {
  return { tool_name: 'Bash', tool_input: { command } };
}

// ── findSensitiveEnvAssignment (decisão pura) ────────────────────────────────

test('find: BLOQUEIA export ANTHROPIC_API_KEY=sk-... (com a razão da var)', () => {
  assert.deepEqual(findSensitiveEnvAssignment('export ANTHROPIC_API_KEY=sk-123'), {
    var: 'ANTHROPIC_API_KEY',
    reason: DEFAULT_SENSITIVE_VARS.ANTHROPIC_API_KEY,
  });
});

test('find: BLOQUEIA export com valor entre aspas (nome antes do = é o sinal)', () => {
  assert.equal(findSensitiveEnvAssignment('export ANTHROPIC_API_KEY="sk-123"')?.var, 'ANTHROPIC_API_KEY');
  assert.equal(findSensitiveEnvAssignment("export GITHUB_TOKEN='ghp_x'")?.var, 'GITHUB_TOKEN');
});

test('find: BLOQUEIA prefixo VAR=valor cmd (um ou mais prefixos)', () => {
  assert.equal(findSensitiveEnvAssignment('ANTHROPIC_API_KEY=sk node script.js')?.var, 'ANTHROPIC_API_KEY');
  assert.equal(
    findSensitiveEnvAssignment('NODE_ENV=prod CLOUDFLARE_API_TOKEN=tok wrangler deploy')?.var,
    'CLOUDFLARE_API_TOKEN',
  );
});

test('find: BLOQUEIA após o verbo env (env VAR=valor cmd)', () => {
  assert.equal(findSensitiveEnvAssignment('env GITHUB_TOKEN=tok gh api user')?.var, 'GITHUB_TOKEN');
  assert.equal(findSensitiveEnvAssignment('env -i ANTHROPIC_API_KEY=sk node x.js')?.var, 'ANTHROPIC_API_KEY');
});

test('find: BLOQUEIA declare -x e local com atribuição sensível', () => {
  assert.equal(findSensitiveEnvAssignment('declare -x ANTHROPIC_API_KEY=sk')?.var, 'ANTHROPIC_API_KEY');
  assert.equal(findSensitiveEnvAssignment('local GITHUB_TOKEN=tok')?.var, 'GITHUB_TOKEN');
});

test('find: PERMITE export NODE_ENV/DEBUG (vars não sensíveis)', () => {
  assert.equal(findSensitiveEnvAssignment('export NODE_ENV=production'), null);
  assert.equal(findSensitiveEnvAssignment('export DEBUG=true'), null);
  assert.equal(findSensitiveEnvAssignment('NODE_ENV=production node script.js'), null);
});

test('find: PERMITE unset (é o fix — nunca bloqueia)', () => {
  assert.equal(findSensitiveEnvAssignment('unset ANTHROPIC_API_KEY'), null);
});

test('find: PERMITE export VAR sem valor (sem `=` não bloqueia)', () => {
  assert.equal(findSensitiveEnvAssignment('export ANTHROPIC_API_KEY'), null);
});

test('find: PERMITE literal entre aspas e argumento comum / flag', () => {
  assert.equal(findSensitiveEnvAssignment('echo "export ANTHROPIC_API_KEY=x"'), null);
  assert.equal(findSensitiveEnvAssignment('mytool --ANTHROPIC_API_KEY=x'), null);
  assert.equal(findSensitiveEnvAssignment('mytool --opt=ANTHROPIC_API_KEY=x'), null);
  assert.equal(findSensitiveEnvAssignment('node script.js ANTHROPIC_API_KEY=x'), null);
});

test('find: PERMITE comando vazio/estranho (fail-open)', () => {
  assert.equal(findSensitiveEnvAssignment(''), null);
  assert.equal(findSensitiveEnvAssignment('ls -la'), null);
});

// ── matches ──────────────────────────────────────────────────────────────────

test('matches: Bash + atribuição sensível → true; demais formas → false', () => {
  assert.equal(matches(bashInput('export ANTHROPIC_API_KEY=sk-123')), true);
  assert.equal(matches(bashInput('GITHUB_TOKEN=tok gh api user')), true);
  assert.equal(matches(bashInput('env CLOUDFLARE_API_TOKEN=tok wrangler deploy')), true);
  assert.equal(matches(bashInput('export NODE_ENV=production')), false);
  assert.equal(matches(bashInput('unset ANTHROPIC_API_KEY')), false);
  assert.equal(matches(bashInput('echo "export ANTHROPIC_API_KEY=x"')), false);
});

test('matches: tool != Bash → false', () => {
  assert.equal(
    matches({ tool_name: 'Read', tool_input: { command: 'export ANTHROPIC_API_KEY=sk-123' } }),
    false,
  );
});

// ── execute (deny no molde das vizinhas) ─────────────────────────────────────

test('execute: export sensível → deny nomeando a var e a razão específica', () => {
  const out = execute(bashInput('export CLOUDFLARE_API_TOKEN=tok'), { rule: {} });
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  const reason = out.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /^senescal: env var 'CLOUDFLARE_API_TOKEN'/);
  assert.match(reason, /use wrangler auth/);
});

test('execute: formas permitidas → null (fail-open)', () => {
  for (const cmd of [
    'export NODE_ENV=production',
    'export DEBUG=true',
    'unset ANTHROPIC_API_KEY',
    'export ANTHROPIC_API_KEY',
    'echo "export ANTHROPIC_API_KEY=x"',
  ]) {
    assert.equal(execute(bashInput(cmd), { rule: {} }), null, cmd);
  }
});

test('execute: rule.message do config faz override (placeholders {var}/{reason})', () => {
  const out = execute(bashInput('export GITHUB_TOKEN=tok'), {
    rule: { message: 'bloqueado: {var} ({reason})' },
  });
  assert.equal(
    out.hookSpecificOutput.permissionDecisionReason,
    `bloqueado: GITHUB_TOKEN (${DEFAULT_SENSITIVE_VARS.GITHUB_TOKEN})`,
  );
});

test('execute/find: rule.sensitiveVars customizado bloqueia var nova da tabela', () => {
  const rule = { sensitiveVars: { MINHA_CHAVE_SECRETA: 'motivo customizado' } };
  assert.deepEqual(findSensitiveEnvAssignment('export MINHA_CHAVE_SECRETA=x', rule.sensitiveVars), {
    var: 'MINHA_CHAVE_SECRETA',
    reason: 'motivo customizado',
  });
  assert.equal(matches(bashInput('MINHA_CHAVE_SECRETA=x node s.js'), { rule }), true);
  const out = execute(bashInput('export MINHA_CHAVE_SECRETA=x'), { rule });
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /MINHA_CHAVE_SECRETA/);
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /motivo customizado/);
  // Tabela presente substitui o default (molde positional-before-flags).
  assert.equal(execute(bashInput('export ANTHROPIC_API_KEY=x'), { rule }), null);
});

// ── meta + config ────────────────────────────────────────────────────────────

test('meta: name/events/priority 180 (segurança vence as demais)', () => {
  assert.deepEqual(meta, { name: 'env-var-leak', events: ['PreToolUse'], priority: 180 });
});

test('default: 3 vars sensíveis com razões não vazias', () => {
  assert.deepEqual(Object.keys(DEFAULT_SENSITIVE_VARS).sort(), [
    'ANTHROPIC_API_KEY', 'CLOUDFLARE_API_TOKEN', 'GITHUB_TOKEN',
  ]);
  for (const reason of Object.values(DEFAULT_SENSITIVE_VARS)) {
    assert.ok(typeof reason === 'string' && reason.length > 0);
  }
});

test('config.json template: entrada env-var-leak espelha o default', () => {
  const cfg = JSON.parse(fs.readFileSync(TEMPLATE_CONFIG, 'utf8'));
  const entry = cfg.rules['env-var-leak'];
  assert.equal(entry.enabled, true);
  assert.equal(entry.priority, 180);
  assert.deepEqual(entry.sensitiveVars, { ...DEFAULT_SENSITIVE_VARS });
});

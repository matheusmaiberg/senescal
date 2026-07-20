/**
 * test/schema.test.mjs — Validador declarativo genérico (lib/schema.mjs, TG-02)
 *
 * Cobre:
 *   (a) `validate()` genérico sobre PERSONA_DESCRIPTOR / ROLE_SPEC_DESCRIPTOR.
 *   (b) `validatePersona`/`validateRoleSpec` (wrappers de conveniência).
 *   (c) `personaMode()` — derivação light|full.
 *   (d) Backward-compat: as 6 personas REAIS de `.prismanage/agents.json`
 *       (fonte primária hoje, ver lib/agents-registry.mjs) passam limpo pelo
 *       schema — nenhuma tem tokenEnv/githubLogin, todas são modo "light".
 *
 * Zero rede — funções puramente determinísticas (exceto (d), que lê o
 * `.prismanage/agents.json` real do repositório via `readAgentsJson()`).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PERSONA_DESCRIPTOR,
  ROLE_SPEC_DESCRIPTOR,
  validate,
  validatePersona,
  validateRoleSpec,
  personaMode,
} from '../src/lib/schema.mjs';

import { readAgentsJson } from '../src/lib/agents-registry.mjs';

// ─── validate() genérico — Persona ──────────────────────────────────────────

test('validate(PERSONA_DESCRIPTOR): persona leve (só name) — não lança', () => {
  assert.doesNotThrow(() => validate(PERSONA_DESCRIPTOR, { name: 'Fulana' }, { role: 'pr-reviewer' }));
});

test('validate(PERSONA_DESCRIPTOR): persona completa (name+githubLogin+tokenEnv) — não lança', () => {
  assert.doesNotThrow(() =>
    validate(PERSONA_DESCRIPTOR, { name: 'Fulana', githubLogin: 'fulana-gh', tokenEnv: 'X_TOKEN' }, { role: 'pr-reviewer' }),
  );
});

test('validate(PERSONA_DESCRIPTOR): rejeita fail-loud quando falta name', () => {
  assert.throws(
    () => validate(PERSONA_DESCRIPTOR, { githubLogin: 'f' }, { role: 'pr-reviewer' }),
    (err) => err instanceof Error && err.message.includes('pr-reviewer') && err.message.includes('name'),
  );
});

test('validate(PERSONA_DESCRIPTOR): rejeita fail-loud quando tokenEnv está declarado sem githubLogin', () => {
  assert.throws(
    () => validate(PERSONA_DESCRIPTOR, { name: 'F', tokenEnv: 'T' }, { role: 'pr-reviewer' }),
    (err) => err instanceof Error && err.message.includes('pr-reviewer') && err.message.includes('githubLogin'),
  );
});

// ─── validate() genérico — RoleSpec ─────────────────────────────────────────

test('validate(ROLE_SPEC_DESCRIPTOR): kind "llm" com claudeAgent+model — não lança', () => {
  assert.doesNotThrow(() =>
    validate(ROLE_SPEC_DESCRIPTOR, { color: 'purple', claudeAgent: 'github-implementor', kind: 'llm', model: 'sonnet' }, { role: 'implementor' }),
  );
});

test('validate(ROLE_SPEC_DESCRIPTOR): kind "gate" dispensa claudeAgent/model — não lança', () => {
  assert.doesNotThrow(() =>
    validate(ROLE_SPEC_DESCRIPTOR, { color: 'green', claudeAgent: null, kind: 'gate' }, { role: 'quality-gate' }),
  );
});

test('validate(ROLE_SPEC_DESCRIPTOR): kind "human" dispensa claudeAgent/model — não lança', () => {
  assert.doesNotThrow(() =>
    validate(ROLE_SPEC_DESCRIPTOR, { claudeAgent: null, kind: 'human', model: null }, { role: 'humano' }),
  );
});

test('validate(ROLE_SPEC_DESCRIPTOR): rejeita fail-loud kind "foo" (fora do enum)', () => {
  assert.throws(
    () => validate(ROLE_SPEC_DESCRIPTOR, { kind: 'foo' }, { role: 'devops' }),
    (err) => err instanceof Error && err.message.includes('devops') && err.message.includes('kind'),
  );
});

test('validate(ROLE_SPEC_DESCRIPTOR): rejeita fail-loud kind "llm" sem claudeAgent nem model', () => {
  assert.throws(
    () => validate(ROLE_SPEC_DESCRIPTOR, { kind: 'llm' }, { role: 'devops' }),
    (err) => err instanceof Error && err.message.includes('devops') && err.message.includes('claudeAgent') && err.message.includes('model'),
  );
});

test('validate(ROLE_SPEC_DESCRIPTOR): rejeita fail-loud quando falta kind (obrigatório incondicional)', () => {
  assert.throws(
    () => validate(ROLE_SPEC_DESCRIPTOR, { color: 'teal' }, { role: 'devops' }),
    (err) => err instanceof Error && err.message.includes('devops') && err.message.includes('kind'),
  );
});

// ─── validatePersona / validateRoleSpec (wrappers) ──────────────────────────

test('validatePersona: delega a validate(PERSONA_DESCRIPTOR, ...) — mesmo comportamento', () => {
  assert.doesNotThrow(() => validatePersona('pr-reviewer', { name: 'F' }));
  assert.throws(() => validatePersona('pr-reviewer', {}), (err) => err.message.includes('name'));
});

test('validateRoleSpec: delega a validate(ROLE_SPEC_DESCRIPTOR, ...) — mesmo comportamento', () => {
  assert.doesNotThrow(() => validateRoleSpec('implementor', { claudeAgent: 'github-implementor', kind: 'llm', model: 'sonnet' }));
  assert.throws(() => validateRoleSpec('devops', { kind: 'foo' }), (err) => err.message.includes('kind'));
});

// ─── personaMode() — derivação light|full ───────────────────────────────────

test('personaMode: persona só com name → "light"', () => {
  assert.equal(personaMode({ name: 'F' }), 'light');
});

test('personaMode: persona com name+title+voice (sem tokenEnv) → "light"', () => {
  assert.equal(personaMode({ name: 'F', title: 'Cargo', voice: 'voz' }), 'light');
});

test('personaMode: persona com tokenEnv+githubLogin → "full"', () => {
  assert.equal(personaMode({ name: 'F', githubLogin: 'f-gh', tokenEnv: 'F_TOKEN' }), 'full');
});

test('personaMode: persona ausente/undefined → "light" (não lança)', () => {
  assert.equal(personaMode(undefined), 'light');
});

// ─── Backward-compat: .prismanage/agents.json REAL deste repositório ────────

test('backward-compat: todas as personas reais de .prismanage/agents.json passam limpo pelo schema', () => {
  const agentsJson = readAgentsJson();
  assert.ok(agentsJson, '.prismanage/agents.json deveria existir neste repositório');
  const personas = agentsJson.personas ?? {};
  assert.ok(Object.keys(personas).length > 0, 'esperava ao menos 1 persona real configurada');

  for (const [role, persona] of Object.entries(personas)) {
    assert.doesNotThrow(
      () => validatePersona(role, persona),
      `persona real "${role}" deveria ser válida pelo schema (backward-compat)`,
    );
  }
});

test('backward-compat: nenhuma persona real de .prismanage/agents.json declara tokenEnv → todas modo "light"', () => {
  const agentsJson = readAgentsJson();
  const personas = agentsJson?.personas ?? {};
  for (const [role, persona] of Object.entries(personas)) {
    assert.equal(personaMode(persona), 'light', `persona real "${role}" deveria ser modo light`);
  }
});

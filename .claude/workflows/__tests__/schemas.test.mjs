// Testes estruturais dos schemas compartilhados. Não valida o JSON Schema
// completo (seria overkill) — valida os contratos que os workflows assumem:
// required fields, enums, tipos. Se um schema muda de forma incompatível
// (campo required removido, enum trocado), estes testes pegam.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  REVIEW_SCHEMA,
  EXECUTION_SCHEMA,
  IMPL_SCHEMA,
  GEN_SCHEMA,
  PLAN_SCHEMA,
  VERIFY_SCHEMA,
  DISCOVERY_SCHEMA,
} from '../lib/schemas.mjs'

// ── REVIEW_SCHEMA (4 workflows usam) ───────────────────────────────────────

test('REVIEW_SCHEMA: required = verdict + bugs + summary', () => {
  assert.deepStrictEqual(
    [...REVIEW_SCHEMA.required].sort(),
    ['bugs', 'summary', 'verdict']
  )
})

test('REVIEW_SCHEMA: verdict enum correto', () => {
  assert.deepStrictEqual(
    REVIEW_SCHEMA.properties.verdict.enum,
    ['approve', 'needs_fixes', 'reject']
  )
})

test('REVIEW_SCHEMA: bugs é array de objetos com file/description/severity required', () => {
  const bugs = REVIEW_SCHEMA.properties.bugs
  assert.strictEqual(bugs.type, 'array')
  assert.deepStrictEqual(
    [...bugs.items.required].sort(),
    ['description', 'file', 'severity']
  )
})

test('REVIEW_SCHEMA: severity enum error/warn/info', () => {
  assert.deepStrictEqual(
    REVIEW_SCHEMA.properties.bugs.items.properties.severity.enum,
    ['error', 'warn', 'info']
  )
})

// ── EXECUTION_SCHEMA (agent-task) ──────────────────────────────────────────

test('EXECUTION_SCHEMA: required inclui branch/commits/summary/files_changed/checks_passed', () => {
  assert.deepStrictEqual(
    [...EXECUTION_SCHEMA.required].sort(),
    ['branch', 'checks_passed', 'commits', 'files_changed', 'summary']
  )
})

test('EXECUTION_SCHEMA: checks_passed é boolean', () => {
  assert.strictEqual(EXECUTION_SCHEMA.properties.checks_passed.type, 'boolean')
})

// ── IMPL_SCHEMA (implement-milestone-issues + prismanage-task) ─────────────

test('IMPL_SCHEMA: ok é required e boolean', () => {
  assert.ok(IMPL_SCHEMA.required.includes('ok'))
  assert.strictEqual(IMPL_SCHEMA.properties.ok.type, 'boolean')
})

test('IMPL_SCHEMA: issue_number NÃO é required (é opcional p/ cross-talk check)', () => {
  assert.ok(!IMPL_SCHEMA.required.includes('issue_number'))
  assert.strictEqual(IMPL_SCHEMA.properties.issue_number.type, 'number')
})

test('IMPL_SCHEMA: branch/commits/files_changed required', () => {
  for (const field of ['branch', 'commits', 'files_changed']) {
    assert.ok(IMPL_SCHEMA.required.includes(field), `esperava ${field} em required`)
  }
})

// ── GEN_SCHEMA (plan-milestone) ────────────────────────────────────────────

test('GEN_SCHEMA: milestone_number + title required', () => {
  assert.deepStrictEqual(
    [...GEN_SCHEMA.required].sort(),
    ['milestone_number', 'title']
  )
})

// ── PLAN_SCHEMA (plan-milestone) ───────────────────────────────────────────

test('PLAN_SCHEMA: umbrella_issue + issues required', () => {
  assert.deepStrictEqual(
    [...PLAN_SCHEMA.required].sort(),
    ['issues', 'umbrella_issue']
  )
})

test('PLAN_SCHEMA: issues é array de números', () => {
  assert.strictEqual(PLAN_SCHEMA.properties.issues.type, 'array')
  assert.strictEqual(PLAN_SCHEMA.properties.issues.items.type, 'number')
})

// ── VERIFY_SCHEMA (plan-milestone) ─────────────────────────────────────────

test('VERIFY_SCHEMA: 3 booleans required (ears/playbook/queue)', () => {
  assert.deepStrictEqual(
    [...VERIFY_SCHEMA.required].sort(),
    ['ears_ok', 'playbook_ok', 'queue_ready']
  )
  for (const field of ['ears_ok', 'playbook_ok', 'queue_ready']) {
    assert.strictEqual(VERIFY_SCHEMA.properties[field].type, 'boolean')
  }
})

// ── DISCOVERY_SCHEMA (implement-milestone-issues) ──────────────────────────

test('DISCOVERY_SCHEMA: required = milestone_number + milestone_title + issues', () => {
  assert.deepStrictEqual(
    [...DISCOVERY_SCHEMA.required].sort(),
    ['issues', 'milestone_number', 'milestone_title']
  )
})

test('DISCOVERY_SCHEMA: issues é array de {number, title}', () => {
  const issues = DISCOVERY_SCHEMA.properties.issues
  assert.strictEqual(issues.type, 'array')
  assert.deepStrictEqual(
    [...issues.items.required].sort(),
    ['number', 'title']
  )
})

// ── integridade geral ─────────────────────────────────────────────────────

test('todos os schemas têm type=object no topo', () => {
  for (const [name, schema] of Object.entries({
    REVIEW_SCHEMA, EXECUTION_SCHEMA, IMPL_SCHEMA,
    GEN_SCHEMA, PLAN_SCHEMA, VERIFY_SCHEMA, DISCOVERY_SCHEMA,
  })) {
    assert.strictEqual(schema.type, 'object', `${name}.type deveria ser 'object'`)
  }
})

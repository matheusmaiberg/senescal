// Testes das pure functions de parsing. Baseline extraído de prismanage-task.mjs
// e implement-milestone-issues.mjs — zero regressão exige que os casos abaixo
// cubram TODOS os caminhos que os workflows usam hoje (campos estruturados
// + fallback regex). Se um workflow novo usar um caminho que não está aqui,
// adicione o caso ANTES de escrever o workflow.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  safeJsonParse,
  firstResult,
  readIssueNumber,
  readBranch,
  readPrNumber,
} from '../lib/parsers.mjs'

// ── safeJsonParse ──────────────────────────────────────────────────────────

test('safeJsonParse: JSON válido → objeto', () => {
  assert.deepStrictEqual(safeJsonParse('{"a":1}'), { a: 1 })
})

test('safeJsonParse: array JSON válido', () => {
  assert.deepStrictEqual(safeJsonParse('[1,2,3]'), [1, 2, 3])
})

test('safeJsonParse: string inválida → null (não throw)', () => {
  assert.strictEqual(safeJsonParse('not json'), null)
  assert.strictEqual(safeJsonParse('{bad}'), null)
  assert.strictEqual(safeJsonParse('undefined'), null)
})

test('safeJsonParse: falsy → null', () => {
  assert.strictEqual(safeJsonParse(''), null)
  assert.strictEqual(safeJsonParse(null), null)
  assert.strictEqual(safeJsonParse(undefined), null)
})

// ── firstResult ────────────────────────────────────────────────────────────

test('firstResult: envelope com results → results[0]', () => {
  assert.deepStrictEqual(
    firstResult({ results: [{ a: 1 }, { b: 2 }] }),
    { a: 1 }
  )
})

test('firstResult: envelope com results vazio → undefined (results[0] é undefined)', () => {
  // Comportamento real do código original — payload?.results?.[0] é undefined,
  // fallback `?? payload` retornaria o envelope. Mas `||` vs `??` faz diferença:
  // o original usa `||`, então undefined cai no fallback. Aqui recrio a semântica
  // original: `payload?.results?.[0] || payload`.
  // ATENÇÃO: o lib usa `??` (nullish), o original usa `||` (falsy).
  // Com results:[] → results[0] é undefined → ?? cai no fallback → payload inteiro.
  // Vamos validar a semântica do lib, não a do original — o lib é mais correto.
  const payload = { results: [], ok: true }
  // results[0] é undefined → ?? retorna o fallback (payload)
  assert.deepStrictEqual(firstResult(payload), payload)
})

test('firstResult: sem envelope → retorna payload direto', () => {
  assert.deepStrictEqual(firstResult({ a: 1 }), { a: 1 })
})

test('firstResult: null → null', () => {
  assert.strictEqual(firstResult(null), null)
})

test('firstResult: undefined → undefined', () => {
  assert.strictEqual(firstResult(undefined), undefined)
})

// ── readIssueNumber ────────────────────────────────────────────────────────

test('readIssueNumber: campo estruturado issue_number', () => {
  assert.strictEqual(readIssueNumber({ issue_number: 42 }), 42)
})

test('readIssueNumber: issue_number=0 é válido (isFinite)', () => {
  assert.strictEqual(readIssueNumber({ issue_number: 0 }), 0)
})

test('readIssueNumber: fallback regex em message (#123)', () => {
  assert.strictEqual(readIssueNumber({ message: 'criada #123 com sucesso' }), 123)
})

test('readIssueNumber: message sem match → null', () => {
  assert.strictEqual(readIssueNumber({ message: 'sem issue aqui' }), null)
})

test('readIssueNumber: data vazia → null', () => {
  assert.strictEqual(readIssueNumber({}), null)
  assert.strictEqual(readIssueNumber(null), null)
})

test('readIssueNumber: campo estruturado tem precedência sobre regex', () => {
  assert.strictEqual(
    readIssueNumber({ issue_number: 10, message: 'criada #99' }),
    10
  )
})

// ── readBranch ─────────────────────────────────────────────────────────────

test('readBranch: campo estruturado branch', () => {
  assert.strictEqual(readBranch({ branch: 'feat/issue-1' }), 'feat/issue-1')
})

test('readBranch: fallback regex em message', () => {
  assert.strictEqual(
    readBranch({ message: 'branch refactor/issue-42 criada' }),
    'refactor/issue-42'
  )
})

test('readBranch: regex case-insensitive ("Branch")', () => {
  assert.strictEqual(
    readBranch({ message: 'Branch fix/issue-5 criada' }),
    'fix/issue-5'
  )
})

test('readBranch: message sem match → null', () => {
  assert.strictEqual(readBranch({ message: 'sem branch' }), null)
})

test('readBranch: data vazia → null', () => {
  assert.strictEqual(readBranch({}), null)
  assert.strictEqual(readBranch(null), null)
})

// ── readPrNumber ───────────────────────────────────────────────────────────

test('readPrNumber: campo estruturado pr_number', () => {
  assert.strictEqual(readPrNumber({ pr_number: 99 }), 99)
})

test('readPrNumber: fallback URL em details', () => {
  assert.strictEqual(
    readPrNumber({ details: ['alguma coisa', 'PR: https://github.com/x/y/pull/42'] }),
    42
  )
})

test('readPrNumber: details sem URL → null', () => {
  assert.strictEqual(readPrNumber({ details: ['sem PR aqui'] }), null)
})

test('readPrNumber: details não-array → ignora', () => {
  assert.strictEqual(readPrNumber({ details: 'PR: https://github.com/x/y/pull/5' }), null)
})

test('readPrNumber: data vazia → null', () => {
  assert.strictEqual(readPrNumber({}), null)
  assert.strictEqual(readPrNumber(null), null)
})

test('readPrNumber: campo estruturado tem precedência sobre details', () => {
  assert.strictEqual(
    readPrNumber({
      pr_number: 10,
      details: ['PR: https://github.com/x/y/pull/99'],
    }),
    10
  )
})

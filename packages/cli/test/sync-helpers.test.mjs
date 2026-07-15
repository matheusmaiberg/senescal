/**
 * Testes dos helpers puros de sync (node:test built-in, zero deps).
 * Rodar: node --test packages/cli/test/sync-helpers.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parsePrNumber, normalizeStatus, parseTasksForPR, choosePRMilestone, classifyPRAction } from '../src/github/lib/sync-helpers.mjs';

// ── parsePrNumber ─────────────────────────────────────────────────────────────

test('parsePrNumber: URL normal', () => {
  assert.equal(parsePrNumber('https://github.com/owner/repo/pull/42'), '42');
});

test('parsePrNumber: URL com trailing slash', () => {
  assert.equal(parsePrNumber('https://github.com/owner/repo/pull/42/'), '42');
});

test('parsePrNumber: URL com query string', () => {
  assert.equal(parsePrNumber('https://github.com/owner/repo/pull/42?tab=files'), '42');
});

test('parsePrNumber: URL com fragment/hash', () => {
  assert.equal(parsePrNumber('https://github.com/owner/repo/pull/42#issuecomment-123'), '42');
});

test('parsePrNumber: URL inválida (sem /pull/)', () => {
  assert.throws(
    () => parsePrNumber('https://github.com/owner/repo/issues/42'),
    /URL de PR inválida/,
  );
});

test('parsePrNumber: string vazia lança erro', () => {
  assert.throws(() => parsePrNumber(''), /URL de PR inválida/);
});

test('parsePrNumber: null lança erro', () => {
  assert.throws(() => parsePrNumber(null), /URL de PR inválida/);
});

test('parsePrNumber: URL com sufixo de path adicional (não é PR)', () => {
  // /pull/42/commits não tem um /pull/<N> seguido de separador válido no final do número
  // O regex aceita /pull/42 dentro de /pull/42/commits porque tem / depois do 42
  assert.equal(parsePrNumber('https://github.com/owner/repo/pull/42/commits'), '42');
});

// ── normalizeStatus ───────────────────────────────────────────────────────────

test('normalizeStatus: espaços', () => {
  assert.equal(normalizeStatus('In Progress'), 'inprogress');
});

test('normalizeStatus: underscore', () => {
  assert.equal(normalizeStatus('in_progress'), 'inprogress');
});

test('normalizeStatus: hífen', () => {
  assert.equal(normalizeStatus('in-progress'), 'inprogress');
});

test('normalizeStatus: maiúsculas mistas', () => {
  assert.equal(normalizeStatus('IN-PROGRESS'), 'inprogress');
});

test('normalizeStatus: string simples', () => {
  assert.equal(normalizeStatus('Done'), 'done');
});

test('normalizeStatus: Review com variação de caixa', () => {
  assert.equal(normalizeStatus('REVIEW'), 'review');
});

test('normalizeStatus: null → string vazia', () => {
  assert.equal(normalizeStatus(null), '');
});

test('normalizeStatus: undefined → string vazia', () => {
  assert.equal(normalizeStatus(undefined), '');
});

// ── parseTasksForPR ───────────────────────────────────────────────────────────

test('parseTasksForPR: extrai checkboxes marcadas e desmarcadas', () => {
  const md = [
    '## Tarefas',
    '- [ ] primeira',
    '- [x] segunda',
    'texto solto',
    '  - [ ] terceira indentada',
  ].join('\n');
  assert.equal(parseTasksForPR(md), '- [ ] primeira\n- [x] segunda\n- [ ] terceira indentada');
});

test('parseTasksForPR: aceita estados estendidos [~] e [!]', () => {
  const md = '- [~] em progresso\n- [!] bloqueada';
  assert.equal(parseTasksForPR(md), '- [~] em progresso\n- [!] bloqueada');
});

test('parseTasksForPR: sem nenhuma tarefa → null', () => {
  assert.equal(parseTasksForPR('apenas texto\nsem checkbox'), null);
});

test('parseTasksForPR: vazio → null', () => {
  assert.equal(parseTasksForPR(''), null);
});

test('parseTasksForPR: aceita asterisco como marcador', () => {
  assert.equal(parseTasksForPR('* [ ] item'), '* [ ] item');
});

// ── choosePRMilestone ─────────────────────────────────────────────────────────

test('choosePRMilestone: prioriza o milestone da issue (CASO 2)', () => {
  const meta = { number: 14, title: 'Fim da Trilha' };
  const active = { number: 9, title: 'Admin Panel' };
  assert.equal(choosePRMilestone(meta, active), meta);
});

test('choosePRMilestone: issue sem milestone cai no ativo', () => {
  const active = { number: 9, title: 'Admin Panel' };
  assert.equal(choosePRMilestone(null, active), active);
});

test('choosePRMilestone: nenhum dos dois → null', () => {
  assert.equal(choosePRMilestone(null, null), null);
});

test('choosePRMilestone: meta presente mas sem number → cai no ativo', () => {
  const active = { number: 9, title: 'Admin Panel' };
  assert.equal(choosePRMilestone({ number: null, title: 'x' }, active), active);
});

test('choosePRMilestone: ambos presentes → meta ganha (não o ativo)', () => {
  const meta = { number: 14, title: 'A' };
  const active = { number: 9, title: 'B' };
  assert.equal(choosePRMilestone(meta, active).number, 14);
});

// ── classifyPRAction ──────────────────────────────────────────────────────────

test('classifyPRAction: OPEN → merge', () => {
  assert.deepEqual(classifyPRAction('OPEN'), { action: 'merge', ok: true });
});

test('classifyPRAction: MERGED → reconcile', () => {
  assert.deepEqual(classifyPRAction('MERGED'), { action: 'reconcile', ok: true });
});

test('classifyPRAction: case-insensitive (merged)', () => {
  assert.deepEqual(classifyPRAction('merged'), { action: 'reconcile', ok: true });
});

test('classifyPRAction: CLOSED → não processável', () => {
  const r = classifyPRAction('CLOSED');
  assert.equal(r.ok, false);
  assert.equal(r.action, null);
  assert.match(r.message, /não processável/);
});

test('classifyPRAction: null → não processável', () => {
  assert.equal(classifyPRAction(null).ok, false);
});

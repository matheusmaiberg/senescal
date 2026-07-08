/**
 * test/rehydrate-meaning.test.mjs — Enriquecimento de significado do
 * check context / check queue (issue #31)
 *
 * Testa: truncTitle, issueRef, ageLabel (lib/text.mjs); summarizeTasksLabel,
 * formatLastAction, boardIssueNumber (check/context.mjs); buildQueueNextCommand
 * (check/queue.mjs).
 * Zero rede — funções puramente determinísticas (nowMs fixo em todos os casos
 * com idade).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { truncTitle, issueRef, ageLabel } from '../src/github/lib/text.mjs';
import { summarizeTasksLabel, formatLastAction, boardIssueNumber } from '../src/github/check/context.mjs';
import { buildQueueNextCommand } from '../src/github/check/queue.mjs';

const NOW = new Date('2026-07-08T12:00:00Z').getTime();

// ─── truncTitle ────────────────────────────────────────────────────────────

test('truncTitle: curto inalterado', () => {
  assert.equal(truncTitle('Fix bug'), 'Fix bug');
});

test('truncTitle: exatamente no limite inalterado', () => {
  const t = 'A'.repeat(40);
  assert.equal(truncTitle(t, 40), t);
});

test('truncTitle: 41+ chars trunca em max chars terminando em …', () => {
  const t = 'A'.repeat(41);
  const result = truncTitle(t, 40);
  assert.equal(result.length, 40);
  assert.ok(result.endsWith('…'));
  assert.equal(result, 'A'.repeat(39) + '…');
});

test('truncTitle: null/undefined vira string vazia', () => {
  assert.equal(truncTitle(null), '');
  assert.equal(truncTitle(undefined), '');
});

// ─── issueRef ──────────────────────────────────────────────────────────────

test('issueRef: com título — #N "título"', () => {
  assert.equal(issueRef(31, 'algum título curto'), '#31 "algum título curto"');
});

test('issueRef: sem título — só #N (nunca aspas vazias)', () => {
  assert.equal(issueRef(31, null), '#31');
  assert.equal(issueRef(31, undefined), '#31');
  assert.equal(issueRef(31, ''), '#31');
});

// ─── ageLabel ──────────────────────────────────────────────────────────────

test('ageLabel: <60min → Xmin atrás', () => {
  assert.equal(ageLabel(NOW - 5 * 60000, NOW), '5min atrás');
});

test('ageLabel: <24h → Xh atrás', () => {
  assert.equal(ageLabel(NOW - 3 * 3600000, NOW), '3h atrás');
});

test('ageLabel: >=24h → Xd atrás', () => {
  assert.equal(ageLabel(NOW - 2 * 86400000, NOW), '2d atrás');
});

test('ageLabel: timestamp inválido → null', () => {
  assert.equal(ageLabel('not-a-date', NOW), null);
});

// ─── summarizeTasksLabel ─────────────────────────────────────────────────────

test('summarizeTasksLabel: [] → "sem task"', () => {
  assert.equal(summarizeTasksLabel([]), 'sem task');
  assert.equal(summarizeTasksLabel(null), 'sem task');
});

test('summarizeTasksLabel: 1 item com número+título', () => {
  const result = summarizeTasksLabel([{ number: 427, title: 'UI admin de tarifas' }]);
  assert.equal(result, issueRef(427, 'UI admin de tarifas'));
});

test('summarizeTasksLabel: 5 itens com cap 3 → 3 refs + " +2"', () => {
  const items = [1, 2, 3, 4, 5].map((n) => ({ number: n, title: `Título ${n}` }));
  const result = summarizeTasksLabel(items, 3);
  const expectedShown = items.slice(0, 3).map((t) => issueRef(t.number, t.title)).join(', ');
  assert.equal(result, `${expectedShown} +2`);
});

test('summarizeTasksLabel: item sem number usa truncTitle(title, 20)', () => {
  const longTitle = 'Um título bem longo que passa de vinte caracteres';
  const result = summarizeTasksLabel([{ title: longTitle }]);
  assert.equal(result, truncTitle(longTitle, 20));
});

// ─── formatLastAction ────────────────────────────────────────────────────────

test('formatLastAction: só PR mergeado', () => {
  const mergedPr = {
    number: 684,
    title: 'fix(payments): GatewayConf compatível com FactoryConfig',
    mergedAt: new Date(NOW - 3 * 3600000).toISOString(),
  };
  const result = formatLastAction(mergedPr, null, NOW);
  assert.equal(result, `PR ${issueRef(684, mergedPr.title)} merged 3h atrás`);
});

test('formatLastAction: só diário, COM hora', () => {
  const journal = {
    issue: { number: 683, title: 'reconcile multi-gateway via PaymentGatewayResolver' },
    entry: { date: '2026-07-08', time: '07:00', stage: 'review' },
  };
  const result = formatLastAction(null, journal, NOW);
  assert.equal(result, `${issueRef(683, journal.issue.title)} → review (diário) 5h atrás`);
});

test('formatLastAction: só diário, SEM hora — assume 00:00Z', () => {
  const journal = {
    issue: { number: 683, title: 'reconcile multi-gateway' },
    entry: { date: '2026-07-08', time: null, stage: 'implementing' },
  };
  // NOW = 2026-07-08T12:00:00Z; sem hora assume 00:00Z do mesmo dia → 12h atrás
  const result = formatLastAction(null, journal, NOW);
  assert.equal(result, `${issueRef(683, journal.issue.title)} → implementing (diário) 12h atrás`);
});

test('formatLastAction: ambos presentes — o mais recente vence (PR mais recente)', () => {
  const mergedPr = { number: 684, title: 'PR recente', mergedAt: new Date(NOW - 1 * 3600000).toISOString() };
  const journal = {
    issue: { number: 683, title: 'diário antigo' },
    entry: { date: '2026-07-08', time: '07:00', stage: 'review' }, // 5h atrás
  };
  const result = formatLastAction(mergedPr, journal, NOW);
  assert.equal(result, `PR ${issueRef(684, mergedPr.title)} merged 1h atrás`);
});

test('formatLastAction: ambos presentes — o mais recente vence (diário mais recente)', () => {
  const mergedPr = { number: 684, title: 'PR antigo', mergedAt: new Date(NOW - 10 * 3600000).toISOString() };
  const journal = {
    issue: { number: 683, title: 'diário recente' },
    entry: { date: '2026-07-08', time: '11:00', stage: 'review' }, // 1h atrás
  };
  const result = formatLastAction(mergedPr, journal, NOW);
  assert.equal(result, `${issueRef(683, journal.issue.title)} → review (diário) 1h atrás`);
});

test('formatLastAction: nenhuma fonte válida → null', () => {
  assert.equal(formatLastAction(null, null, NOW), null);
  assert.equal(formatLastAction({ number: 1, title: 'x' }, null, NOW), null); // sem mergedAt
  assert.equal(formatLastAction(null, { issue: { number: 1, title: 'x' }, entry: {} }, NOW), null); // sem date
});

// ─── boardIssueNumber ──────────────────────────────────────────────────────

test('boardIssueNumber: "#31" (formato listProjectItemsAsync) → 31', () => {
  assert.equal(boardIssueNumber({ number: '#31' }), 31);
});

test('boardIssueNumber: "(draft)" → undefined', () => {
  assert.equal(boardIssueNumber({ number: '(draft)' }), undefined);
});

test('boardIssueNumber: number já int → mesmo int', () => {
  assert.equal(boardIssueNumber({ number: 31 }), 31);
});

// ─── buildQueueNextCommand ────────────────────────────────────────────────────

test('buildQueueNextCommand: ramo needsDepsSync retorna comando PURO sem anotação', () => {
  const result = buildQueueNextCommand({
    needsDepsSync: true,
    milestoneNumber: 5,
    milestoneTitle: 'Milestone qualquer',
    firstBroken: null,
    next: { number: 31, title: 'alvo' },
    queue: [],
    titleOf: () => null,
  });
  assert.equal(result, 'prismanage github sync deps --milestone 5');
});

test('buildQueueNextCommand: ramo firstBroken (playbook incompleto)', () => {
  const firstBroken = { number: 31, title: 'algum título', playbook_missing: ['Objetivo', 'Critérios'] };
  const result = buildQueueNextCommand({
    needsDepsSync: false,
    milestoneNumber: 12,
    milestoneTitle: 'rehydrate-meaning — snapshot com significado',
    firstBroken,
    next: null,
    queue: [],
    titleOf: () => null,
  });
  const ms = `milestone #12 "${truncTitle('rehydrate-meaning — snapshot com significado')}"`;
  const expected = `spec-planner (fable) completa a issue ${issueRef(31, 'algum título')}: falta Objetivo; Critérios — ${ms}`;
  assert.equal(result, expected);
});

test('buildQueueNextCommand: ramo next contém "— alvo: #N ..." e milestone', () => {
  const next = { number: 31, title: 'rehydrate/check: enriquecer o snapshot' };
  const result = buildQueueNextCommand({
    needsDepsSync: false,
    milestoneNumber: 12,
    milestoneTitle: 'rehydrate-meaning — snapshot com significado',
    firstBroken: null,
    next,
    queue: [],
    titleOf: () => null,
  });
  const ms = `milestone #12 "${truncTitle('rehydrate-meaning — snapshot com significado')}"`;
  assert.equal(result, `prismanage github check playbook 31 — alvo: ${issueRef(31, next.title)} · ${ms}`);
  assert.ok(result.includes('— alvo: #31'));
  assert.ok(result.includes(ms));
});

test('buildQueueNextCommand: ramo aguardar resolve título dos blockers via titleOf', () => {
  const titleMap = { 29: 'título do bloqueador 29', 30: 'título do bloqueador 30' };
  const result = buildQueueNextCommand({
    needsDepsSync: false,
    milestoneNumber: 12,
    milestoneTitle: 'rehydrate-meaning — snapshot com significado',
    firstBroken: null,
    next: null,
    queue: [{ open_blockers: [29, 30] }],
    titleOf: (n) => titleMap[n] ?? null,
  });
  const ms = `milestone #12 "${truncTitle('rehydrate-meaning — snapshot com significado')}"`;
  const blockers = `${issueRef(29, titleMap[29])}, ${issueRef(30, titleMap[30])}`;
  assert.equal(result, `aguardar fechamento de ${blockers} — ${ms}`);
});

test('buildQueueNextCommand: milestoneTitle null → "milestone #M" sem aspas', () => {
  const next = { number: 31, title: 'alvo' };
  const result = buildQueueNextCommand({
    needsDepsSync: false,
    milestoneNumber: 5,
    milestoneTitle: null,
    firstBroken: null,
    next,
    queue: [],
    titleOf: () => null,
  });
  assert.ok(result.includes('milestone #5'));
  assert.ok(!result.includes('milestone #5 "'));
});

test('buildQueueNextCommand: nenhum ramo aplicável → null', () => {
  const result = buildQueueNextCommand({
    needsDepsSync: false,
    milestoneNumber: 5,
    milestoneTitle: null,
    firstBroken: null,
    next: null,
    queue: [],
    titleOf: () => null,
  });
  assert.equal(result, null);
});

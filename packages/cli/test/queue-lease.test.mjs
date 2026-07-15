/**
 * test/queue-lease.test.mjs — lease-aware queue selection (issue #114)
 *
 * Garante que issues já reservadas por outra sessão (pipeline in-flight) não
 * sejam re-escolhidas como próxima pelo `github check queue`, e que `sync start`
 * recuse reclaim de issue em andamento.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { pickNext, buildQueueNextCommand, buildStatusFlag } from '../src/github/check/queue.mjs';
import { IN_FLIGHT } from '../src/github/lib/playbook.mjs';
import { checkLeaseConflict } from '../src/github/sync/start.mjs';

function item(overrides = {}) {
  return {
    number: 1,
    title: 'Issue',
    pipeline_state: null,
    ready: true,
    playbook_ok: true,
    in_flight: false,
    open_blockers: [],
    playbook_missing: [],
    ...overrides,
  };
}

test('pickNext: issue implementing NÃO é escolhida como next', () => {
  const queue = [
    item({ number: 10, pipeline_state: 'implementing', in_flight: true }),
    item({ number: 11, pipeline_state: null, in_flight: false }),
  ];
  const next = pickNext(queue);
  assert.equal(next?.number, 11);
});

test('pickNext: issue ready/sem estado É escolhida', () => {
  const queue = [
    item({ number: 20, pipeline_state: 'ready', in_flight: false }),
    item({ number: 21, pipeline_state: null, in_flight: false }),
  ];
  const next = pickNext(queue);
  assert.equal(next?.number, 20);
});

test('pickNext: issue escalated É elegível', () => {
  assert.equal(IN_FLIGHT.has('escalated'), false, 'escalated não deve ser in-flight');
  const queue = [
    item({ number: 30, pipeline_state: 'escalated', in_flight: false }),
  ];
  const next = pickNext(queue);
  assert.equal(next?.number, 30);
});

test('pickNext + buildQueueNextCommand: quando só restam in-flight, next é null e next_command reflete isso', () => {
  const queue = [
    item({ number: 40, pipeline_state: 'implementing', in_flight: true }),
    item({ number: 41, pipeline_state: 'review', in_flight: true }),
  ];
  const next = pickNext(queue);
  assert.equal(next, null);

  const allReadyInFlight = queue.some((i) => i.ready && i.playbook_ok)
    && queue.every((i) => !i.ready || !i.playbook_ok || i.in_flight);
  const cmd = buildQueueNextCommand({
    needsDepsSync: false,
    milestoneNumber: 1,
    milestoneTitle: 'M1',
    firstBroken: null,
    next,
    queue,
    titleOf: () => null,
    allInFlight: allReadyInFlight,
  });
  assert.ok(cmd.includes('em andamento'), `esperava menção a "em andamento", obtido: ${cmd}`);
});

test('buildStatusFlag: prioridade in_flight > escalated > playbook > ready > bloqueada', () => {
  assert.ok(
    buildStatusFlag(item({ in_flight: true, pipeline_state: 'implementing' })).includes('EM ANDAMENTO'),
    'in_flight deve ter prioridade máxima',
  );
  assert.equal(
    buildStatusFlag(item({ pipeline_state: 'escalated', playbook_ok: true, ready: true })),
    ' [ESCALADA]',
    'escalated deve ter sufixo próprio mesmo se ready',
  );
  assert.ok(
    buildStatusFlag(item({ playbook_ok: false, playbook_missing: ['falta gates'] })).includes('playbook incompleto'),
  );
  assert.equal(buildStatusFlag(item({ ready: true })), ' [READY]');
  assert.ok(
    buildStatusFlag(item({ ready: false, open_blockers: [5] })).includes('bloqueada por #5'),
  );
});

test('checkLeaseConflict: recusa quando in-flight + worktree ativa', () => {
  const conflict = checkLeaseConflict({
    pipelineState: 'implementing',
    worktree: { path: '/worktrees/114' },
    force: false,
  });
  assert.equal(conflict?.ok, false);
  assert.ok(conflict?.message.includes('em andamento'));
});

test('checkLeaseConflict: permite quando force=true', () => {
  assert.equal(
    checkLeaseConflict({ pipelineState: 'implementing', worktree: { path: '/worktrees/114' }, force: true }),
    null,
  );
});

test('checkLeaseConflict: permite quando estado não é in-flight', () => {
  assert.equal(
    checkLeaseConflict({ pipelineState: 'ready', worktree: { path: '/worktrees/114' }, force: false }),
    null,
  );
});

test('checkLeaseConflict: permite quando não há worktree (label pode ser resíduo)', () => {
  assert.equal(
    checkLeaseConflict({ pipelineState: 'review', worktree: null, force: false }),
    null,
  );
});

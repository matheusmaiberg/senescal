/**
 * test/queue-lease.test.mjs — lease-aware queue selection (issue #114)
 *
 * Garante que issues já reservadas por outra sessão (pipeline in-flight) não
 * sejam re-escolhidas como próxima pelo `github check queue`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { pickNext, buildQueueNextCommand, IN_FLIGHT } from '../src/github/check/queue.mjs';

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

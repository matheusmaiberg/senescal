/**
 * Testes de classifyDepActions (sync deps, issue #505) — node:test built-in, zero deps.
 * Rodar: node --test test/github-sync-deps.test.mjs
 *
 * Fronteira: o loop de aplicação em deps.mjs run() faz I/O (auth + gh) sem seam
 * de injeção, então não é exercitado aqui; a decisão pura (add / skip-closed /
 * error) que o loop consome é coberta pelo helper testado abaixo.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { classifyDepActions } from '../src/github/sync/deps.mjs';

test('classifyDepActions: alvo OPEN → add, com id de banco', () => {
  const actions = classifyDepActions(
    [{ issue: 10, add: [20] }],
    new Map([[20, { number: 20, state: 'OPEN', id: 999 }]]),
  );
  assert.deepEqual(actions, [
    { issue: 10, dep: 20, action: 'add', state: 'OPEN', id: 999, error: null },
  ]);
});

test('classifyDepActions: alvo CLOSED → skip-closed (dependência satisfeita)', () => {
  const actions = classifyDepActions(
    [{ issue: 10, add: [20] }],
    new Map([[20, { number: 20, state: 'CLOSED', id: 999 }]]),
  );
  assert.deepEqual(actions, [
    { issue: 10, dep: 20, action: 'skip-closed', state: 'CLOSED', id: 999, error: null },
  ]);
});

test('classifyDepActions: state em minúsculas é normalizado', () => {
  const actions = classifyDepActions(
    [{ issue: 10, add: [20, 21] }],
    new Map([
      [20, { state: 'closed', id: 1 }],
      [21, { state: 'open', id: 2 }],
    ]),
  );
  assert.deepEqual(actions.map((a) => a.action), ['skip-closed', 'add']);
});

test('classifyDepActions: sem estado (dep inexistente/undefined) → error', () => {
  const actions = classifyDepActions(
    [{ issue: 10, add: [20] }],
    new Map(),
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action, 'error');
  assert.match(actions[0].error, /#20/);
});

test('classifyDepActions: null e statesByNumber ausente → error', () => {
  assert.equal(classifyDepActions([{ issue: 1, add: [2] }], new Map([[2, null]]))[0].action, 'error');
  assert.equal(classifyDepActions([{ issue: 1, add: [2] }], null)[0].action, 'error');
  assert.equal(classifyDepActions([{ issue: 1, add: [2] }])[0].action, 'error');
});

test('classifyDepActions: erro de leitura (Error) → error com a 1ª linha da mensagem', () => {
  const actions = classifyDepActions(
    [{ issue: 10, add: [20] }],
    new Map([[20, new Error('gh api ... 404 Not Found\ndetalhe extra')]]),
  );
  assert.equal(actions[0].action, 'error');
  assert.equal(actions[0].error, 'gh api ... 404 Not Found');
});

test('classifyDepActions: entrada { error } → error', () => {
  const actions = classifyDepActions(
    [{ issue: 10, add: [20] }],
    new Map([[20, { error: '404 Not Found' }]]),
  );
  assert.equal(actions[0].action, 'error');
  assert.equal(actions[0].error, '404 Not Found');
});

test('classifyDepActions: estado ausente/desconhecido → error', () => {
  const [semEstado] = classifyDepActions([{ issue: 10, add: [20] }], new Map([[20, { id: 5 }]]));
  assert.equal(semEstado.action, 'error');
  assert.match(semEstado.error, /ausente/);

  const [desconhecido] = classifyDepActions([{ issue: 10, add: [20] }], new Map([[20, { state: 'MERGED', id: 5 }]]));
  assert.equal(desconhecido.action, 'error');
  assert.match(desconhecido.error, /desconhecido/);
});

test('classifyDepActions: aceita objeto simples (não só Map) e string de estado', () => {
  const actions = classifyDepActions(
    [{ issue: 10, add: [20, 21] }],
    { 20: 'CLOSED', 21: { state: 'OPEN', id: 7 } },
  );
  assert.deepEqual(actions.map((a) => a.action), ['skip-closed', 'add']);
  assert.equal(actions[1].id, 7);
});

test('classifyDepActions: preserva ordem issue/dep em plano misto', () => {
  const planned = [
    { issue: 10, add: [20, 21] },
    { issue: 11, add: [22] },
  ];
  const states = new Map([
    [20, { state: 'OPEN', id: 200 }],
    [21, { state: 'CLOSED', id: 210 }],
    // 22 ausente → error
  ]);
  const actions = classifyDepActions(planned, states);
  assert.deepEqual(
    actions.map((a) => [a.issue, a.dep, a.action]),
    [
      [10, 20, 'add'],
      [10, 21, 'skip-closed'],
      [11, 22, 'error'],
    ],
  );
});

test('classifyDepActions: plano vazio/sem add → []', () => {
  assert.deepEqual(classifyDepActions([], new Map()), []);
  assert.deepEqual(classifyDepActions([{ issue: 1, add: [] }], new Map()), []);
  assert.deepEqual(classifyDepActions(null, new Map()), []);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMilestoneLines } from '../src/github/check/milestones.mjs';

const M = {
  number: 21, title: 'app-layer/f1', state: 'open',
  open_issues: 1, closed_issues: 9, description: 'Objetivo: X\nEARS: PMS-010',
};

test('não-verbose omite a descrição (compat byte-a-byte)', () => {
  const lines = buildMilestoneLines([M], { number: 21 }, { verbose: false });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /#21 \[ATIVO\] app-layer\/f1 — 90% \(9\/10\)/);
  assert.ok(!lines.some((l) => l.includes('PMS-010')));
});

test('verbose imprime a descrição indentada', () => {
  const lines = buildMilestoneLines([M], null, { verbose: true });
  assert.ok(lines.some((l) => l.includes('EARS: PMS-010')));
  assert.ok(lines.some((l) => l.startsWith('    ')));
});

test('verbose com descrição vazia mostra marcador', () => {
  const lines = buildMilestoneLines([{ ...M, description: '' }], null, { verbose: true });
  assert.ok(lines.some((l) => l.includes('(sem descrição)')));
});

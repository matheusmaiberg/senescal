import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMilestoneLines } from '../src/github/check/milestones.mjs';

const M = {
  number: 21, title: 'app-layer/f1', state: 'open',
  open_issues: 1, closed_issues: 9, description: 'Objetivo: X\nEARS: PMS-010',
};

test('não-verbose omite a descrição e usa o layout em colunas', () => {
  const lines = buildMilestoneLines([M], { number: 21 }, { verbose: false });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /#\s+Milestone\s+Progresso/);
  assert.match(lines[1], /#21/);
  assert.ok(lines[1].includes('[ATIVO]'));
  assert.ok(lines[1].includes('app-layer/f1'));
  assert.ok(lines[1].includes('90% (9/10)'));
  assert.ok(!lines.some((l) => l.includes('PMS-010')));
});

test('verbose imprime a descrição indentada após a linha do milestone', () => {
  const lines = buildMilestoneLines([M], null, { verbose: true });
  assert.match(lines[0], /#\s+Milestone\s+Progresso/);
  assert.ok(lines[1].includes('#21'));
  assert.ok(lines[1].includes('app-layer/f1'));
  assert.ok(lines[1].includes('90% (9/10)'));
  assert.equal(lines[2], '    Objetivo: X');
  assert.equal(lines[3], '    EARS: PMS-010');
  assert.equal(lines.length, 4);
});

test('verbose com descrição vazia mostra marcador', () => {
  const lines = buildMilestoneLines([{ ...M, description: '' }], null, { verbose: true });
  assert.ok(lines.some((l) => l.includes('(sem descrição)')));
  assert.ok(lines.some((l) => l === '    (sem descrição)'));
});

test('milestone fechado exibe [fechado]', () => {
  const closed = { ...M, number: 6, title: 'view-layer/f1', state: 'closed' };
  const lines = buildMilestoneLines([closed], null, { verbose: false });
  assert.ok(lines[1].includes('#6'));
  assert.ok(lines[1].includes('[fechado]'));
  assert.ok(!lines[1].includes('[ATIVO]'));
});

test('ativo e fechado coexistem como badges', () => {
  const closed = { ...M, number: 6, title: 'view-layer/f1', state: 'closed' };
  const lines = buildMilestoneLines([closed], { number: 6 }, { verbose: false });
  assert.ok(lines[1].includes('[ATIVO]'));
  assert.ok(lines[1].includes('[fechado]'));
});

test('total=0 exibe sem issues', () => {
  const empty = { ...M, open_issues: 0, closed_issues: 0 };
  const lines = buildMilestoneLines([empty], null, { verbose: false });
  assert.ok(lines[1].includes('sem issues'));
});

test('due_on aparece no título', () => {
  const withDue = { ...M, due_on: '2026-01-31T23:59:59Z' };
  const lines = buildMilestoneLines([withDue], null, { verbose: false });
  assert.ok(lines[1].includes('app-layer/f1'));
  assert.ok(lines[1].includes('due 2026-01-31'));
});

test('2 milestones alinham a coluna Progresso à direita', () => {
  const other = {
    number: 6, title: 'view-layer/f1', state: 'closed',
    open_issues: 0, closed_issues: 10, description: '',
  };
  const lines = buildMilestoneLines([M, other], { number: 21 }, { verbose: false });
  assert.equal(lines.length, 3);
  assert.ok(lines[0].endsWith('Progresso'));
  assert.ok(lines[1].includes('#21'));
  assert.ok(lines[1].endsWith('90% (9/10)'));
  assert.ok(lines[2].includes('#6'));
  assert.ok(lines[2].endsWith('100% (10/10)'));
  // Progresso (última coluna, right) termina na mesma coluna nas 3 linhas.
  assert.equal(lines[0].length, lines[1].length);
  assert.equal(lines[1].length, lines[2].length);
});

test('verbose interpõe a descrição entre milestones distintos (ordem preservada)', () => {
  const other = {
    number: 6, title: 'view-layer/f1', state: 'closed',
    open_issues: 0, closed_issues: 10, description: 'Desc B',
  };
  const first = { ...M, description: 'Desc A' };
  const lines = buildMilestoneLines([first, other], null, { verbose: true });
  assert.equal(lines.length, 5);
  assert.match(lines[0], /#\s+Milestone\s+Progresso/);
  assert.ok(lines[1].includes('#21'));
  assert.equal(lines[2], '    Desc A');
  assert.ok(lines[3].includes('#6'));
  assert.equal(lines[4], '    Desc B');
  const idx = (needle) => lines.findIndex((l) => l.includes(needle));
  assert.ok(idx('#21') < idx('Desc A'));
  assert.ok(idx('Desc A') < idx('#6'));
  assert.ok(idx('#6') < idx('Desc B'));
});

test('milestones vazio retorna []', () => {
  assert.deepEqual(buildMilestoneLines([], null), []);
  assert.deepEqual(buildMilestoneLines([], null, { verbose: true }), []);
});

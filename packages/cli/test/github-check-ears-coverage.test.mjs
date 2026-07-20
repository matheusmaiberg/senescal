import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEarsCoverage } from '../src/github/check/ears.mjs';

test('milestone bug-driven (sem EARS na descrição) NÃO falha', () => {
  const r = evaluateEarsCoverage({
    milestoneNumber: 21,
    description: 'app-layer/f1 — Zero git/gh cru. Corrige buracos do inventário.',
    issues: [{ number: 1, title: 'fix leitura', body: 'x' }],
  });
  assert.equal(r.ok, true);
  assert.match(r.message, /não é spec-driven|sem requisitos EARS/i);
});

test('spec-driven com requisito sem issue falha', () => {
  const r = evaluateEarsCoverage({
    milestoneNumber: 2,
    description: 'Cobre PMS-010, PMS-011.',
    issues: [{ number: 5, title: 'TG-01 PMS-010', body: '' }],
  });
  assert.equal(r.ok, false);
  assert.match(r.message, /PMS-011/);
});

test('spec-driven totalmente coberto passa', () => {
  const r = evaluateEarsCoverage({
    milestoneNumber: 2,
    description: 'Cobre PMS-010, PMS-011.',
    issues: [
      { number: 5, title: 'PMS-010', body: '' },
      { number: 6, title: 'PMS-011', body: '' },
    ],
  });
  assert.equal(r.ok, true);
  assert.match(r.message, /Cobertura EARS completa/);
});

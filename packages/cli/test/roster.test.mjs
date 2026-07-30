/**
 * test/roster.test.mjs — Mapa de núcleo (lib/roster.mjs)
 *
 * Testa: ROSTER, getRosterEntry, findRoleByClaudeAgent.
 * Zero rede — funções puramente determinísticas.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ROSTER, getRosterEntry, findRoleByClaudeAgent } from '../src/lib/roster.mjs';
import { ACTORS } from '../src/github/lib/actors.mjs';

// ─── ROSTER ──────────────────────────────────────────────────────────────────

test('ROSTER: contém exatamente os 7 papéis esperados (analista ativado no TG-01)', () => {
  assert.deepEqual(
    Object.keys(ROSTER).sort(),
    ['implementor', 'orquestrador', 'pr-reviewer', 'quality-gate', 'spec-planner', 'test-author', 'analista'].sort(),
  );
});

test('AP-006: cores todas distintas', () => {
  const cores = Object.values(ROSTER).map((e) => e.color);
  assert.equal(new Set(cores).size, cores.length);
});

test('ROSTER: valores exatos por papel', () => {
  assert.equal(ROSTER['orquestrador'].color, 'blue');
  assert.equal(ROSTER['spec-planner'].color, 'cyan');
  assert.equal(ROSTER['test-author'].color,  'orange');
  assert.equal(ROSTER['implementor'].color,  'purple');
  assert.equal(ROSTER['pr-reviewer'].color,  'red');
  assert.equal(ROSTER['quality-gate'].color, 'green');
  assert.equal(ROSTER['analista'].color,     'yellow');
});

test('ROSTER: é imutável (Object.freeze no mapa e em cada entrada)', () => {
  assert.ok(Object.isFrozen(ROSTER));
  for (const entry of Object.values(ROSTER)) {
    assert.ok(Object.isFrozen(entry));
  }
});

test('Invariante de núcleo: nenhuma entrada tem name/model/voice/githubLogin/tokenEnv', () => {
  const forbidden = ['name', 'model', 'voice', 'githubLogin', 'tokenEnv'];
  for (const entry of Object.values(ROSTER)) {
    for (const key of forbidden) {
      assert.ok(!(key in entry), `campo proibido "${key}" encontrado em entrada do ROSTER`);
    }
  }
});

test('ROSTER: kind "gate" só em quality-gate; as 5 llm têm claudeAgent string não-vazia', () => {
  for (const [role, entry] of Object.entries(ROSTER)) {
    if (role === 'quality-gate') {
      assert.equal(entry.kind, 'gate');
      assert.equal(entry.claudeAgent, null);
    } else {
      assert.equal(entry.kind, 'llm');
      assert.equal(typeof entry.claudeAgent, 'string');
      assert.ok(entry.claudeAgent.length > 0);
    }
  }
});

test('Coerência com ACTORS: todo papel de ACTORS (exceto humano) existe em ROSTER', () => {
  for (const role of Object.keys(ACTORS)) {
    if (role === 'humano') continue;
    assert.ok(role in ROSTER, `papel "${role}" de ACTORS não existe em ROSTER`);
  }
});

// ─── getRosterEntry ────────────────────────────────────────────────────────────

test('getRosterEntry: papel conhecido retorna entrada correta', () => {
  assert.equal(getRosterEntry('spec-planner').color, 'cyan');
});

test('getRosterEntry: papel desconhecido retorna null', () => {
  assert.equal(getRosterEntry('nao-existe'), null);
});

test('getRosterEntry: guarda de prototype — "__proto__" e "constructor" retornam null', () => {
  assert.equal(getRosterEntry('__proto__'), null);
  assert.equal(getRosterEntry('constructor'), null);
});

// ─── findRoleByClaudeAgent ───────────────────────────────────────────────────

test('findRoleByClaudeAgent: claudeAgent conhecido retorna papel correto', () => {
  assert.equal(findRoleByClaudeAgent('github-implementor'), 'implementor');
});

test('findRoleByClaudeAgent: claudeAgent inexistente retorna null', () => {
  assert.equal(findRoleByClaudeAgent('inexistente'), null);
});

test('findRoleByClaudeAgent: null não deve casar com quality-gate (claudeAgent: null)', () => {
  assert.equal(findRoleByClaudeAgent(null), null);
});

/**
 * test/actors.test.mjs — Mapa de atores (github/lib/actors.mjs)
 *
 * Testa: ACTORS, renderActor (mapa default + mapa customizado).
 * Zero rede — funções puramente determinísticas.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ACTORS, renderActor } from '../src/github/lib/actors.mjs';

// ─── ACTORS ──────────────────────────────────────────────────────────────────

test('ACTORS: contém todos os papéis esperados', () => {
  assert.ok('spec-planner' in ACTORS);
  assert.ok('implementor'  in ACTORS);
  assert.ok('pr-reviewer'  in ACTORS);
  assert.ok('orquestrador' in ACTORS);
  assert.ok('humano'       in ACTORS);
});

test('ACTORS: contém exatamente as 7 chaves esperadas (test-author/analista ativados no TG-01; sem quality-gate)', () => {
  assert.deepEqual(
    Object.keys(ACTORS).sort(),
    ['humano', 'implementor', 'orquestrador', 'pr-reviewer', 'spec-planner', 'test-author', 'analista'].sort(),
  );
  assert.ok('test-author'  in ACTORS, 'test-author agora existe em ACTORS (model: null, TG-01)');
  assert.ok('analista'     in ACTORS, 'analista agora existe em ACTORS (model: null, TG-01)');
  assert.ok(!('quality-gate' in ACTORS), 'quality-gate nunca existiu em ACTORS');
});

test('ACTORS: nenhum papel pina modelo (todos null → herda a sessão)', () => {
  assert.equal(ACTORS['spec-planner'], null);
  assert.equal(ACTORS['implementor'],  null);
  assert.equal(ACTORS['pr-reviewer'],  null);
  assert.equal(ACTORS['orquestrador'], null);
  assert.equal(ACTORS['humano'],       null);
  assert.equal(ACTORS['test-author'],  null);
  assert.equal(ACTORS['analista'],     null);
});

test('ACTORS: é imutável (Object.freeze)', () => {
  assert.ok(Object.isFrozen(ACTORS));
});

// ─── renderActor (mapa default) ───────────────────────────────────────────────

test('renderActor: implementor → "implementor" (sem modelo pinado)', () => {
  assert.equal(renderActor('implementor'), 'implementor');
});

test('renderActor: spec-planner → "spec-planner" (sem modelo pinado)', () => {
  assert.equal(renderActor('spec-planner'), 'spec-planner');
});

test('renderActor: pr-reviewer → "pr-reviewer" (sem modelo pinado)', () => {
  assert.equal(renderActor('pr-reviewer'), 'pr-reviewer');
});

test('renderActor: orquestrador → "orquestrador" (sem modelo pinado)', () => {
  assert.equal(renderActor('orquestrador'), 'orquestrador');
});

test('renderActor: humano → "humano" (sem modelo)', () => {
  assert.equal(renderActor('humano'), 'humano');
});

test('renderActor: test-author → "test-author" (sem modelo pinado; não lança mais, TG-01)', () => {
  assert.equal(renderActor('test-author'), 'test-author');
});

test('renderActor: papel desconhecido → lança Error', () => {
  assert.throws(
    () => renderActor('xyz'),
    (err) => err instanceof Error && err.message.includes('"xyz"'),
  );
});

test('renderActor: erro lista papéis válidos', () => {
  assert.throws(
    () => renderActor('desconhecido'),
    (err) => err.message.includes('spec-planner') && err.message.includes('humano'),
  );
});

// ─── renderActor (mapa customizado — override por config) ─────────────────────

test('renderActor: mapa customizado é respeitado', () => {
  const custom = Object.freeze({ ...ACTORS, 'qa-bot': 'gemini' });
  assert.equal(renderActor('qa-bot', custom), 'qa-bot · gemini');
});

test('renderActor: override de modelo existente via mapa customizado', () => {
  const custom = Object.freeze({ ...ACTORS, implementor: 'haiku' });
  assert.equal(renderActor('implementor', custom), 'implementor · haiku');
});

test('renderActor: papel não presente em mapa customizado lança Error', () => {
  const custom = Object.freeze({ 'qa-bot': 'gemini' });
  assert.throws(() => renderActor('implementor', custom));
});

test('renderActor: mapa com null mantém comportamento de humano', () => {
  const custom = Object.freeze({ 'bot': null });
  assert.equal(renderActor('bot', custom), 'bot');
});

// ─── Determinismo ─────────────────────────────────────────────────────────────

test('renderActor: determinístico (mesmo input → mesmo output)', () => {
  assert.equal(renderActor('implementor'), renderActor('implementor'));
  assert.equal(renderActor('humano'),      renderActor('humano'));
});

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

test('ACTORS: modelos corretos por papel', () => {
  assert.equal(ACTORS['spec-planner'], 'fable');
  assert.equal(ACTORS['implementor'],  'sonnet');
  assert.equal(ACTORS['pr-reviewer'],  'opus');
  assert.equal(ACTORS['orquestrador'], 'fable');
  assert.equal(ACTORS['humano'],       null);
});

test('ACTORS: é imutável (Object.freeze)', () => {
  assert.ok(Object.isFrozen(ACTORS));
});

// ─── renderActor (mapa default) ───────────────────────────────────────────────

test('renderActor: implementor → "implementor · sonnet"', () => {
  assert.equal(renderActor('implementor'), 'implementor · sonnet');
});

test('renderActor: spec-planner → "spec-planner · fable"', () => {
  assert.equal(renderActor('spec-planner'), 'spec-planner · fable');
});

test('renderActor: pr-reviewer → "pr-reviewer · opus"', () => {
  assert.equal(renderActor('pr-reviewer'), 'pr-reviewer · opus');
});

test('renderActor: orquestrador → "orquestrador · fable"', () => {
  assert.equal(renderActor('orquestrador'), 'orquestrador · fable');
});

test('renderActor: humano → "humano" (sem modelo)', () => {
  assert.equal(renderActor('humano'), 'humano');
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

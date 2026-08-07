/**
 * test/session-rehydrate.test.mjs — templates/claude/hooks/rules/session-rehydrate.mjs
 *
 * A migração p/ arquitetura modular de hooks (commit 9731fff, PR #408) removeu
 * o monólito `hooks/session-rehydrate.mjs` e o substituiu pela rule
 * `rules/session-rehydrate.mjs`. A detecção de recursos novos (#121) foi
 * re-implementada PRIVADA no módulo (extractName/scanResources/detectNewResources
 * não são exportados) e o anúncio perdeu o `description` dos recursos — a
 * cobertura unitária antiga (extractName/extractDesc/seenKey/diffNew/
 * formatNewResources/scanResources/readSeen/writeSeen) não tem mais alvo
 * importável. Perda registrada em .prismanage/falhas.md (casa #451).
 *
 * Este arquivo testa o contrato PÚBLICO hermético da rule: meta + matches().
 * execute() não é unit-testável hermeticamente (faz spawnSync de `prismanage`
 * e lê o dir .claude real relativo ao próprio arquivo).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { meta, matches } from '../templates/claude/hooks/rules/session-rehydrate.mjs';

// ─── meta ────────────────────────────────────────────────────────────────────

test('meta: rule session-rehydrate registrada no evento SessionStart', () => {
  assert.equal(meta.name, 'session-rehydrate');
  assert.deepEqual(meta.events, ['SessionStart']);
  assert.equal(typeof meta.priority, 'number');
});

// ─── matches — só re-hidrata após /clear ou /compact ─────────────────────────

test('matches: source clear → true', () => {
  assert.equal(matches({ source: 'clear' }), true);
});

test('matches: source compact → true', () => {
  assert.equal(matches({ source: 'compact' }), true);
});

test('matches: source startup/resume → false (não re-hidrata sessão nova)', () => {
  assert.equal(matches({ source: 'startup' }), false);
  assert.equal(matches({ source: 'resume' }), false);
});

test('matches: source ausente/não-string → false (fail-open)', () => {
  assert.equal(matches({}), false);
  assert.equal(matches({ source: null }), false);
  assert.equal(matches({ source: 123 }), false);
});

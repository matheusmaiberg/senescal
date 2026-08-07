/**
 * Testes de process-detect.mjs.
 *
 * A detecção de processo real é impura (execSync wmic/ps) e depende do SO —
 * testar a função real em CI quebraria o hermetismo. Estes testes cobrem:
 *   - Contrato: `isSessionAlive` é função, retorna booleano
 *   - Edge cases de input: path vazio / nulo → true (fail-safe)
 *   - Integração fraca: em ambiente sem `claude` rodando, deve retornar
 *     false OU true (se o detector falhar) — nunca throw.
 *
 * O comportamento cross-platform (wmic vs ps) é validado manual no smoke
 * (`prismanage agent sync prune --dry-run`).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isSessionAlive } from '../src/agent/lib/process-detect.mjs';

test('isSessionAlive: é função', () => {
  assert.equal(typeof isSessionAlive, 'function');
});

test('isSessionAlive: path nulo → true (fail-safe)', () => {
  assert.equal(isSessionAlive(null), true);
  assert.equal(isSessionAlive(undefined), true);
  assert.equal(isSessionAlive(''), true);
});

test('isSessionAlive: path inexistente não throw — retorna boolean', () => {
  // Caminho que não tem nenhum processo (altamente provável).
  const result = isSessionAlive('/tmp/this-path-does-not-exist-xyz-12345');
  assert.equal(typeof result, 'boolean');
});

test('isSessionAlive: retorna boolean sempre (não throw mesmo com paths esquisitos)', () => {
  const weirdPaths = [
    'caminho com espaço',
    'path/with/slashes',
    'path\\with\\backslashes',
    '/path/with/quotes"weird',
    '/path/with/$dollar',
  ];
  for (const p of weirdPaths) {
    const result = isSessionAlive(p);
    assert.equal(typeof result, 'boolean', `path ${p} não retornou boolean`);
  }
});

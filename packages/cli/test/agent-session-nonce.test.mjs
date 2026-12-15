/**
 * agent-session-nonce.test.mjs — Nonce de posse (agent/lib/session.mjs).
 * Regressão: o nonce era interpolado direto em path — um .agent-owner com
 * nonce "../x" faria claim/revoke operar fora de ~/.senescal/sessions/.
 * Rodar: cd packages/cli && node --test test/agent-session-nonce.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateNonce, claimSession, revokeSession, hasSession } from '../src/agent/lib/session.mjs';

test('nonce: claim/has/revoke de UUID válido funciona ponta a ponta', () => {
  const nonce = generateNonce();
  try {
    assert.equal(claimSession(nonce), true);
    assert.equal(hasSession(nonce), true);
    assert.equal(revokeSession(nonce), true);
    assert.equal(hasSession(nonce), false);
  } finally {
    revokeSession(nonce);
  }
});

test('nonce: claim duplicado falha (wx) em vez de sobrescrever em silêncio', () => {
  const nonce = generateNonce();
  try {
    assert.equal(claimSession(nonce), true);
    assert.equal(claimSession(nonce), false);
  } finally {
    revokeSession(nonce);
  }
});

test('nonce: formato inválido/traversal é rejeitado nas três operações', () => {
  for (const bad of ['../evil', '..\\evil', 'a/b', '', '   ', 'nao-e-uuid', null, undefined, 123]) {
    assert.equal(claimSession(bad), false, `claim ${JSON.stringify(bad)}`);
    assert.equal(hasSession(bad), false, `has ${JSON.stringify(bad)}`);
    assert.equal(revokeSession(bad), false, `revoke ${JSON.stringify(bad)}`);
  }
});

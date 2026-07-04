/**
 * test/comment.test.mjs — github/sync/comment.mjs (postar como persona, genérico)
 *
 * Foco: a função pura de header (commentHeader) e a descoberta/forma do
 * plugin. Zero dependência de rede/auth.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import commentPlugin, { commentHeader } from '../src/github/sync/comment.mjs';

// ─── commentHeader ──────────────────────────────────────────────────────────────

test('commentHeader: com título produz "## <título> — <assinatura>"', () => {
  assert.equal(
    commentHeader('Camila Duarte (Coordenadora de Projetos)', 'Status'),
    '## Status — Camila Duarte (Coordenadora de Projetos)',
  );
});

test('commentHeader: sem título produz "**<assinatura>**"', () => {
  assert.equal(commentHeader('orquestrador · fable', null), '**orquestrador · fable**');
});

// ─── Forma do plugin ────────────────────────────────────────────────────────────

test('plugin comment: tem o shape esperado (name/description/when/run/supports_dry_run)', () => {
  assert.equal(commentPlugin.name, 'github-sync-comment');
  assert.equal(typeof commentPlugin.description, 'string');
  assert.ok(Array.isArray(commentPlugin.when));
  assert.equal(typeof commentPlugin.run, 'function');
  assert.equal(commentPlugin.supports_dry_run, true);
});

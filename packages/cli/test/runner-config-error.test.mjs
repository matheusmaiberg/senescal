/**
 * Testes do branch ConfigError em makePluginErrorResponse (_engine/runner.mjs).
 *
 * Cobre:
 *   ConfigError com hint   — unexpected:false, message real, fix_hint do erro
 *   ConfigError sem hint   — fix_hint:null, unexpected:false, message real
 *   Error genérico         — regressão: comportamento histórico inalterado
 *   throw de string        — não lança; ramo genérico com String(err)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ConfigError } from '../src/lib/errors.mjs';
import { makePluginErrorResponse } from '../src/_engine/runner.mjs';

function makeMeta(overrides = {}) {
  return {
    domain: 'github',
    action: 'check',
    subcommand: 'tokens',
    retryCommand: 'senescal github check tokens',
    startMs: Date.now(),
    dryRun: false,
    ...overrides,
  };
}

// ── ConfigError ──────────────────────────────────────────────────────────────

test('ConfigError com hint: unexpected:false, message real e fix_hint do erro', () => {
  const err = new ConfigError('Configuração obrigatória ausente: repo.owner', {
    fixHint: 'defina repo.owner',
  });
  const result = makePluginErrorResponse(err, makeMeta());

  assert.equal(result.status, 'error');
  assert.equal(result.unexpected, false);
  assert.equal(result.results[0].ok, false);
  assert.equal(result.results[0].message, 'Configuração obrigatória ausente: repo.owner');
  assert.equal(result.results[0].fix_hint, 'defina repo.owner');
  assert.equal(result.results[0].raw_error, 'Configuração obrigatória ausente: repo.owner');
});

test('ConfigError sem hint: fix_hint null, unexpected:false, message real', () => {
  const err = new ConfigError('Configuração obrigatória ausente: repo.owner');
  const result = makePluginErrorResponse(err, makeMeta());

  assert.equal(result.status, 'error');
  assert.equal(result.unexpected, false);
  assert.equal(result.results[0].ok, false);
  assert.equal(result.results[0].message, 'Configuração obrigatória ausente: repo.owner');
  assert.notEqual(result.results[0].message, 'Erro não mapeado no plugin');
  assert.equal(result.results[0].fix_hint, null);
  assert.equal(result.results[0].raw_error, 'Configuração obrigatória ausente: repo.owner');
});

// ── Error genérico (regressão) ───────────────────────────────────────────────

test('Error genérico: mantém comportamento atual (regressão)', () => {
  const result = makePluginErrorResponse(new Error('boom'), makeMeta());

  assert.equal(result.status, 'error');
  assert.equal(result.unexpected, true);
  assert.equal(result.results[0].ok, false);
  assert.equal(result.results[0].message, 'Erro não mapeado no plugin');
  assert.equal(
    result.results[0].fix_hint,
    'Erro inesperado dentro do plugin github/check/tokens — veja rawError para o stack. Se persistir, é bug do senescal; abra uma issue.',
  );
  assert.ok(result.results[0].fix_hint.includes('abra uma issue'));
  assert.equal(result.results[0].raw_error, 'boom');
});

// ── Throw não-Error ──────────────────────────────────────────────────────────

test('throw de string: não lança e cai no ramo genérico com raw_error String(err)', () => {
  let result;
  assert.doesNotThrow(() => {
    result = makePluginErrorResponse('falhou', makeMeta());
  });

  assert.equal(result.status, 'error');
  assert.equal(result.unexpected, true);
  assert.equal(result.results[0].message, 'Erro não mapeado no plugin');
  assert.equal(result.results[0].raw_error, 'falhou');
});

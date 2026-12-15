/**
 * Testes do contrato de erro de configuração (lib/errors.mjs).
 *
 * Cobre:
 *   ConfigError   — instanceof Error, name, message, fixHint (default '')
 *   requireEnv    — presente, ausente, vazia, valor injetado sem ler o ambiente
 *   requireConfig — simples, aninhado, ausente, meio null/não-objeto, vazia,
 *                   0/false válidos, obj null/undefined sem TypeError
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ConfigError, requireConfig, requireEnv } from '../src/lib/errors.mjs';

/** Valida um ConfigError com message/fixHint exatos. */
function assertConfigError(err, message, fixHint) {
  assert.ok(err instanceof ConfigError);
  assert.ok(err instanceof Error);
  assert.equal(err.name, 'ConfigError');
  assert.equal(err.message, message);
  assert.equal(err.fixHint, fixHint);
  return true;
}

// ── ConfigError ──────────────────────────────────────────────────────────────

test('ConfigError: é instanceof Error com name, message e fixHint', () => {
  const err = new ConfigError('falhou', { fixHint: 'defina X' });
  assert.ok(err instanceof Error);
  assert.ok(err instanceof ConfigError);
  assert.equal(err.name, 'ConfigError');
  assert.equal(err.message, 'falhou');
  assert.equal(err.fixHint, 'defina X');
});

test('ConfigError: fixHint default é string vazia quando omitido', () => {
  const err = new ConfigError('falhou');
  assert.equal(err.fixHint, '');
});

// ── requireEnv ───────────────────────────────────────────────────────────────

test('requireEnv: retorna o valor quando presente (injetado)', () => {
  assert.equal(requireEnv('SENESCAL_TEST_PRESENT', 'valor'), 'valor');
});

test('requireEnv: retorna o valor lido de process.env por default', () => {
  const name = 'SENESCAL_TEST_ERRORS_PRESENT_DEFAULT';
  process.env[name] = 'do-ambiente';
  try {
    assert.equal(requireEnv(name), 'do-ambiente');
  } finally {
    delete process.env[name];
  }
});

test('requireEnv: ausente (undefined) lança ConfigError acionável', () => {
  const name = 'SENESCAL_TEST_ERRORS_DEFINITIVAMENTE_AUSENTE';
  delete process.env[name];
  assert.throws(
    () => requireEnv(name),
    (err) => assertConfigError(
      err,
      `Variável de ambiente obrigatória ausente: ${name}`,
      `defina ${name} no ambiente`,
    ),
  );
});

test('requireEnv: string vazia conta como ausente e lança', () => {
  const name = 'SENESCAL_TEST_ERRORS_VAZIA';
  assert.throws(
    () => requireEnv(name, ''),
    (err) => assertConfigError(
      err,
      `Variável de ambiente obrigatória ausente: ${name}`,
      `defina ${name} no ambiente`,
    ),
  );
});

test('requireEnv: valor injetado não lê process.env', () => {
  const name = 'SENESCAL_TEST_ERRORS_INJETADO_SEM_ENV';
  delete process.env[name];
  assert.equal(requireEnv(name, 'injetado'), 'injetado');
});

test('requireEnv: valor só-espaços conta como presente nesta TG', () => {
  // Borda fixada no playbook: sem trim semântico — quem consome decide.
  assert.equal(requireEnv('SENESCAL_TEST_ERRORS_SPACES', '   '), '   ');
});

test('requireEnv: null injetado conta como ausente e lança', () => {
  const name = 'SENESCAL_TEST_ERRORS_NULL';
  assert.throws(
    () => requireEnv(name, null),
    (err) => assertConfigError(
      err,
      `Variável de ambiente obrigatória ausente: ${name}`,
      `defina ${name} no ambiente`,
    ),
  );
});

test('requireEnv: undefined explícito relê process.env (default parameter)', () => {
  const name = 'SENESCAL_TEST_ERRORS_UNDEFINED_RELE_ENV';
  process.env[name] = 'do-ambiente';
  try {
    assert.equal(requireEnv(name, undefined), 'do-ambiente');
  } finally {
    delete process.env[name];
  }
});

test('requireEnv: string vazia injetada lança mesmo com env setado (não cai p/ env)', () => {
  const name = 'SENESCAL_TEST_ERRORS_VAZIA_COM_ENV';
  process.env[name] = 'do-ambiente';
  try {
    assert.throws(
      () => requireEnv(name, ''),
      (err) => assertConfigError(
        err,
        `Variável de ambiente obrigatória ausente: ${name}`,
        `defina ${name} no ambiente`,
      ),
    );
  } finally {
    delete process.env[name];
  }
});

// ── requireConfig ────────────────────────────────────────────────────────────

test('requireConfig: caminho simples presente retorna o valor', () => {
  assert.equal(requireConfig('owner', { owner: 'matheusmaiberg' }), 'matheusmaiberg');
});

test('requireConfig: dot-path aninhado presente retorna o valor', () => {
  assert.equal(requireConfig('repo.owner', { repo: { owner: 'senescal' } }), 'senescal');
});

test('requireConfig: ausente no topo lança ConfigError acionável', () => {
  assert.throws(
    () => requireConfig('owner', {}),
    (err) => assertConfigError(
      err,
      'Configuração obrigatória ausente: owner',
      'defina owner na configuração do projeto',
    ),
  );
});

test('requireConfig: ausente no meio (intermediário null) lança ConfigError', () => {
  assert.throws(
    () => requireConfig('repo.owner', { repo: null }),
    (err) => assertConfigError(
      err,
      'Configuração obrigatória ausente: repo.owner',
      'defina repo.owner na configuração do projeto',
    ),
  );
});

test('requireConfig: ausente no meio (intermediário não-objeto) lança ConfigError', () => {
  assert.throws(
    () => requireConfig('repo.owner', { repo: 'nao-e-objeto' }),
    (err) => assertConfigError(
      err,
      'Configuração obrigatória ausente: repo.owner',
      'defina repo.owner na configuração do projeto',
    ),
  );
});

test('requireConfig: valor string vazia conta como ausente e lança', () => {
  assert.throws(
    () => requireConfig('owner', { owner: '' }),
    (err) => assertConfigError(
      err,
      'Configuração obrigatória ausente: owner',
      'defina owner na configuração do projeto',
    ),
  );
});

test('requireConfig: valor 0 é válido e não lança', () => {
  assert.equal(requireConfig('retries', { retries: 0 }), 0);
});

test('requireConfig: valor false é válido e não lança', () => {
  assert.equal(requireConfig('enabled', { enabled: false }), false);
});

test('requireConfig: obj null lança ConfigError (não TypeError)', () => {
  assert.throws(
    () => requireConfig('owner', null),
    (err) => {
      assert.ok(!(err instanceof TypeError));
      return assertConfigError(
        err,
        'Configuração obrigatória ausente: owner',
        'defina owner na configuração do projeto',
      );
    },
  );
});

test("requireConfig: 'toString' herdado em {} lança ConfigError (não atravessa prototype)", () => {
  assert.throws(
    () => requireConfig('toString', {}),
    (err) => assertConfigError(
      err,
      'Configuração obrigatória ausente: toString',
      'defina toString na configuração do projeto',
    ),
  );
});

test("requireConfig: 'constructor' herdado em {} lança ConfigError", () => {
  assert.throws(
    () => requireConfig('constructor', {}),
    (err) => assertConfigError(
      err,
      'Configuração obrigatória ausente: constructor',
      'defina constructor na configuração do projeto',
    ),
  );
});

test("requireConfig: '__proto__' herdado em {} lança ConfigError", () => {
  assert.throws(
    () => requireConfig('__proto__', {}),
    (err) => assertConfigError(
      err,
      'Configuração obrigatória ausente: __proto__',
      'defina __proto__ na configuração do projeto',
    ),
  );
});

test("requireConfig: 'a.__proto__' herdado no meio lança ConfigError", () => {
  assert.throws(
    () => requireConfig('a.__proto__', { a: {} }),
    (err) => assertConfigError(
      err,
      'Configuração obrigatória ausente: a.__proto__',
      'defina a.__proto__ na configuração do projeto',
    ),
  );
});

test("requireConfig: '__proto__' próprio via JSON.parse resolve normalmente (guarda é por-own, não blacklist)", () => {
  const obj = JSON.parse('{"__proto__": {"legitimo": true}}');
  assert.deepEqual(requireConfig('__proto__', obj), { legitimo: true });
});

test('requireConfig: obj undefined lança ConfigError (não TypeError)', () => {
  assert.throws(
    () => requireConfig('owner', undefined),
    (err) => {
      assert.ok(!(err instanceof TypeError));
      return assertConfigError(
        err,
        'Configuração obrigatória ausente: owner',
        'defina owner na configuração do projeto',
      );
    },
  );
});

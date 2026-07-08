/**
 * test/auth-token-env.test.mjs — requireToken honra GITHUB_TOKEN/GH_TOKEN (issue #29)
 *
 * Verifica que o token do ambiente é usado ANTES do spawn de `gh auth token`,
 * eliminando o cold-start (~143ms) pago por todo processo do CLI.
 *
 * Todos os casos são herméticos: a env sempre contém um token não-vazio, então
 * requireToken() retorna sem spawnar o gh. Cada caso importa o módulo FRESCO
 * (query cache-bust) porque requireToken memoiza em `_tokenCache` module-level.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

async function freshRequireToken(v) {
  const mod = await import(`../src/github/lib/auth.mjs?tok=${v}`);
  return mod.requireToken;
}

async function withEnv(vars, fn) {
  const keys = ['GITHUB_TOKEN', 'GH_TOKEN'];
  const prev = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    for (const [k, val] of Object.entries(vars)) process.env[k] = val;
    return await fn();
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test('requireToken: usa GITHUB_TOKEN do env sem spawnar gh', async () => {
  await withEnv({ GITHUB_TOKEN: 'ghp_do_env' }, async () => {
    const r = (await freshRequireToken('a'))();
    assert.equal(r.ok, true);
    assert.equal(r.token, 'ghp_do_env');
  });
});

test('requireToken: cai para GH_TOKEN quando GITHUB_TOKEN ausente', async () => {
  await withEnv({ GH_TOKEN: 'ghp_gh' }, async () => {
    const r = (await freshRequireToken('b'))();
    assert.equal(r.ok, true);
    assert.equal(r.token, 'ghp_gh');
  });
});

test('requireToken: GH_TOKEN precede GITHUB_TOKEN (mesma ordem do gh)', async () => {
  await withEnv({ GH_TOKEN: 'ghp_gh', GITHUB_TOKEN: 'ghp_github' }, async () => {
    const r = (await freshRequireToken('c'))();
    assert.equal(r.token, 'ghp_gh');
  });
});

test('requireToken: whitespace no GH_TOKEN (slot de maior precedência) não mascara GITHUB_TOKEN válido', async () => {
  await withEnv({ GH_TOKEN: '   ', GITHUB_TOKEN: 'ghp_valido' }, async () => {
    const r = (await freshRequireToken('d'))();
    assert.equal(r.ok, true);
    assert.equal(r.token, 'ghp_valido');
  });
});

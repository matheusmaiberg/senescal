/**
 * test/transport.test.mjs — Testes puros do transporte fetch
 *
 * parseLinkNext é testável sem rede — lógica pura de parse de header.
 * execRESTAsync: testa caminhos de erro HTTP e fallback de rede via mock de fetch.
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseLinkNext } from '../src/github/lib/transport/graphql.mjs';

// ─── parseLinkNext ────────────────────────────────────────────────────────────

test('parseLinkNext: header com next e last retorna URL next', () => {
  const header =
    '<https://api.github.com/repos/o/r/issues?page=2>; rel="next", ' +
    '<https://api.github.com/repos/o/r/issues?page=5>; rel="last"';
  assert.equal(
    parseLinkNext(header),
    'https://api.github.com/repos/o/r/issues?page=2'
  );
});

test('parseLinkNext: header somente com last (última página) retorna null', () => {
  const header = '<https://api.github.com/repos/o/r/issues?page=5>; rel="last"';
  assert.equal(parseLinkNext(header), null);
});

test('parseLinkNext: header vazio retorna null', () => {
  assert.equal(parseLinkNext(''), null);
});

test('parseLinkNext: null retorna null', () => {
  assert.equal(parseLinkNext(null), null);
});

test('parseLinkNext: URL com parâmetros complexos é preservada integralmente', () => {
  const url = 'https://api.github.com/repos/o/r/issues?milestone=2&state=open&per_page=100&page=3';
  const header = `<${url}>; rel="next", <https://api.github.com/repos/o/r/issues?page=5>; rel="last"`;
  assert.equal(parseLinkNext(header), url);
});

test('parseLinkNext: prev/first/next em qualquer ordem — retorna next', () => {
  const header =
    '<https://api.github.com/repos/o/r/issues?page=1>; rel="first", ' +
    '<https://api.github.com/repos/o/r/issues?page=1>; rel="prev", ' +
    '<https://api.github.com/repos/o/r/issues?page=3>; rel="next", ' +
    '<https://api.github.com/repos/o/r/issues?page=5>; rel="last"';
  assert.equal(
    parseLinkNext(header),
    'https://api.github.com/repos/o/r/issues?page=3'
  );
});

// ─── execRESTAsync: caminhos de erro ─────────────────────────────────────────
//
// Estratégia: substituir globalThis.fetch por uma função mock antes do import de
// execRESTAsync. Como ESM resolve o binding de fetch em tempo de execução a partir
// de globalThis, podemos trocar o valor antes das chamadas de teste.
//
// requireToken usa _tokenCache em auth.mjs. Definimos GITHUB_TOKEN no env para que
// o primeiro requireToken() possa cair no caminho de env-var via ghCli (token via
// spawn). Para isolar completamente, injetamos o token direto via __TEST_TOKEN env.
// Alternativa: patch de globalThis.fetch via mock.method — usamos assignação direta
// pois fetch é uma propriedade configurável de globalThis.

import { execRESTAsync, execGraphQL } from '../src/github/lib/transport/graphql.mjs';

// Helper: cria uma Response fake com status e body opcionais.
function makeFakeResponse({ status = 200, body = '[]', headers = {} } = {}) {
  const ok = status >= 200 && status < 300;
  return {
    ok,
    status,
    headers: {
      get: (name) => headers[name.toLowerCase()] ?? null,
    },
    json: async () => JSON.parse(body),
    text: async () => body,
  };
}

// Helper: força o cache de token para evitar spawn de gh durante testes.
// Importamos auth.mjs e definimos diretamente o cache interno via side-effect.
// Como não podemos mutar exports ESM, usamos uma variável de ambiente sintética
// e deixamos requireToken ser chamado normalmente — mas queremos evitar o spawn.
// Solução: patch de globalThis.fetch protege apenas o fetch; para requireToken
// não spawnar, injetamos GITHUB_TOKEN antes dos testes que chamam execRESTAsync.
const _originalFetch = globalThis.fetch;
const _originalToken = process.env.GITHUB_TOKEN;

// Garante que requireToken retorne ok:true sem spawn real (usa GITHUB_TOKEN env).
// auth.mjs: o path de ghCli(['auth', 'token']) retorna o valor de `gh auth token`.
// Se já há token em cache (de teste anterior no mesmo processo), reutiliza.
// Definimos antes de importar execRESTAsync para garantir que o módulo auth.mjs
// capture o env correto na primeira chamada.
process.env.GITHUB_TOKEN = process.env.GITHUB_TOKEN || 'test-token-placeholder';

// ── Teste E2-A: 4xx não cai no fallback — lança Error diretamente ────────────

test('execRESTAsync: 4xx lança Error diretamente sem acionar fallback gh', async () => {
  // Mock fetch retorna 404
  let fetchCalled = 0;
  globalThis.fetch = async () => {
    fetchCalled++;
    return makeFakeResponse({ status: 404, body: 'Not Found' });
  };

  try {
    await assert.rejects(
      () => execRESTAsync('/repos/o/r/issues?test=1'),
      (err) => {
        assert.ok(err instanceof Error, 'deve ser Error');
        assert.ok(
          err.message.includes('REST HTTP 404'),
          `mensagem deve conter "REST HTTP 404", obteve: ${err.message}`
        );
        return true;
      },
    );
    assert.equal(fetchCalled, 1, 'fetch deve ter sido chamado exatamente 1 vez (sem retry via fallback)');
  } finally {
    globalThis.fetch = _originalFetch;
  }
});

// ── Teste E2-B: 5xx não cai no fallback — lança Error diretamente ────────────

test('execRESTAsync: 5xx lança Error diretamente sem acionar fallback gh', async () => {
  let fetchCalled = 0;
  globalThis.fetch = async () => {
    fetchCalled++;
    return makeFakeResponse({ status: 500, body: 'Internal Server Error' });
  };

  try {
    await assert.rejects(
      () => execRESTAsync('/repos/o/r/issues?test=2'),
      (err) => {
        assert.ok(err instanceof Error);
        assert.ok(
          err.message.includes('REST HTTP 500'),
          `esperava "REST HTTP 500", obteve: ${err.message}`
        );
        return true;
      },
    );
    assert.equal(fetchCalled, 1, 'fetch deve ter sido chamado exatamente 1 vez');
  } finally {
    globalThis.fetch = _originalFetch;
  }
});

// ── Teste E2-C: falha de rede aciona fallback (mas fallback também pode falhar) ─

test('execRESTAsync: falha de rede (ECONNREFUSED) aciona fallback gh', async () => {
  // fetch lança erro de rede (não é resposta HTTP)
  globalThis.fetch = async () => {
    throw new Error('ECONNREFUSED: connection refused');
  };

  try {
    // O fallback vai tentar spawnar gh — que no ambiente de teste pode falhar
    // com erro diferente (gh não configurado). O ponto é que NÃO lança diretamente
    // o erro de rede; passa pelo fallback. O erro resultante não deve ser ECONNREFUSED.
    let caught = null;
    try {
      await execRESTAsync('/repos/o/r/issues?test=3');
    } catch (err) {
      caught = err;
    }
    // Se chegou aqui (com ou sem erro), confirmar que NÃO é o erro de rede original.
    // O fallback vai processar e lançar o próprio erro (de gh ou de parse).
    if (caught) {
      assert.ok(
        !caught.message.includes('ECONNREFUSED'),
        `erro não deve ser o de rede original, obteve: ${caught.message}`,
      );
    }
    // Se não lançou (gh funcionou no ambiente), tudo bem.
  } finally {
    globalThis.fetch = _originalFetch;
  }
});

// ── P1 residual: execGraphQL síncrono honra opts.maxAttempts ─────────────────
// ghCli não é injetável em transport/graphql.mjs → shim `gh` no PATH contando
// invocações (arquivo contador). win32: Node 24 bloqueia spawn direto de
// .cmd/.bat sem shell, então o shim é `gh.exe` = cópia do node executando o
// script `api` no cwd temporário (execGraphQL não passa cwd ao filho).
// POSIX: script shell `gh` executável.

test('execGraphQL síncrono com maxAttempts:1 → exatamente 1 invocação de gh (sem retry genérico)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'graphql-gh-shim-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const counter = path.join(dir, 'n.txt');
  fs.writeFileSync(counter, '0');
  const origPath = process.env.PATH;
  const origCwd = process.cwd();
  try {
    if (process.platform === 'win32') {
      fs.copyFileSync(process.execPath, path.join(bin, 'gh.exe'));
      fs.writeFileSync(
        path.join(dir, 'api'),
        'const fs=require("fs");const c=' + JSON.stringify(counter) +
          ';let n=parseInt(fs.readFileSync(c,"utf8")||"0",10)+1;fs.writeFileSync(c,String(n));' +
          'process.stderr.write("HTTP 503 Service Unavailable");process.exit(1);',
      );
      process.chdir(dir); // execGraphQL não passa cwd → o filho herda o nosso
    } else {
      const script = '#!/bin/sh\n' +
        `n=$(cat ${JSON.stringify(counter)}); n=$((n+1)); echo $n > ${JSON.stringify(counter)}\n` +
        'echo "HTTP 503 Service Unavailable" >&2; exit 1\n';
      fs.writeFileSync(path.join(bin, 'gh'), script, { mode: 0o755 });
    }
    process.env.PATH = bin + path.delimiter + (origPath || '');
    assert.throws(
      () => execGraphQL('mutation { createIssue(input:{}) { issue { id } } }', {}, { subIssues: true, maxAttempts: 1 }),
      /GraphQL error/,
    );
    assert.equal(
      fs.readFileSync(counter, 'utf8').trim(), '1',
      'maxAttempts:1 → 1 invocação (3 = retry genérico duplicaria a mutation em falha ambígua)',
    );
  } finally {
    process.chdir(origCwd);
    if (origPath === undefined) delete process.env.PATH; else process.env.PATH = origPath;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── Restaurar env ─────────────────────────────────────────────────────────────
// (node:test não tem afterAll — restauramos inline no finally de cada teste;
//  env é restaurado ao fim do processo normalmente, mas limpamos para higiene)
if (!_originalToken) {
  // Restaura o env APÓS os testes, não no carregamento do módulo: se rodar no
  // load, o token placeholder some antes de requireToken() e o teste passa a
  // depender do `gh auth token` do ambiente (verde só onde o gh está autenticado,
  // vermelho no CI). Envolver num `after` mantém o token durante os testes e
  // limpa depois.
  after(() => {
    delete process.env.GITHUB_TOKEN;
  });
}

/**
 * test/resolve-issue-ref.test.mjs — resolveIssueRef: degradação graceful sem read:project
 *
 * Bug #147: o caminho numérico chamava findIssueProjectItem (GraphQL que toca
 * issue.projectItems), que exige `read:project`. Token sem o escopo recebia
 * INSUFFICIENT_SCOPES já na resolução, derrubando `sync state <n>` etc. O fix
 * faz fallback REST (GET repos/:o/:r/issues/:n) → contrato off-board
 * { itemId: null, source: 'repo' }.
 *
 * Estratégia: resolveIssueRef aceita `_deps` (seam de teste) para injetar as
 * funções de lookup — mesmo padrão do gateway em context-write.test.mjs. Zero
 * rede: nenhuma query real é disparada.
 *
 * Rodar: node --test packages/cli/test/resolve-issue-ref.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveIssueRef } from '../src/github/lib/github.mjs';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Erro que o GitHub/gh devolve quando o token não tem read:project. */
const SCOPE_ERR = new Error(
  'GraphQL error: Your token has insufficient scopes [INSUFFICIENT_SCOPES]. ' +
    'Required scopes: read:project',
);

// ─── Caminho numérico: fallback REST quando falte read:project ────────────────

test('numeric + INSUFFICIENT_SCOPES → fallback REST retorna contrato off-board', () => {
  let restCalled = 0;
  const result = resolveIssueRef('42', {
    findProjectItem: () => { throw SCOPE_ERR; },
    findRepoIssueREST: (n) => {
      restCalled += 1;
      assert.equal(n, 42, 'REST recebe o número normalizado');
      return {
        itemId: null,
        issueId: 'I_kwDOAB',
        number: 42,
        title: 'Bug X',
        url: 'https://github.com/acme/repo/issues/42',
      };
    },
  });

  assert.equal(restCalled, 1, 'REST deve ser chamado exatamente 1 vez');
  assert.equal(result.itemId, null, 'itemId null (off-board)');
  assert.equal(result.source, 'repo', "source 'repo'");
  assert.equal(result.number, 42);
  assert.equal(result.title, 'Bug X');
  assert.equal(result.url, 'https://github.com/acme/repo/issues/42');
  assert.equal(result.issueId, 'I_kwDOAB', 'issueId (node_id) propagado do REST');
});

test('numeric com prefixo "#" + scope error → também cai no fallback REST', () => {
  const result = resolveIssueRef('#7', {
    findProjectItem: () => { throw new Error('read:project required'); },
    findRepoIssueREST: (n) => ({ itemId: null, issueId: null, number: n, title: 'T', url: 'u' }),
  });

  assert.equal(result.number, 7);
  assert.equal(result.source, 'repo');
  assert.equal(result.itemId, null);
  assert.equal(result.issueId, null, 'issueId null quando REST não retorna node_id');
});

test('numeric + falha genérica de project (não-scope) → ainda degrada p/ REST', () => {
  // Defensivo: o board-mirror degrada em qualquer falha; resolveIssueRef idem.
  const result = resolveIssueRef('15', {
    findProjectItem: () => { throw new Error('GraphQL HTTP 502: Bad Gateway'); },
    findRepoIssueREST: (n) => ({ itemId: null, issueId: 'I_x', number: n, title: 'Ok', url: 'u' }),
  });

  assert.equal(result.source, 'repo');
  assert.equal(result.title, 'Ok');
});

// ─── Projeto acessível (token COM read:project): comportamento inalterado ─────

test('numeric + project ok com itemId → source "project" (itemId preservado)', () => {
  const result = resolveIssueRef('15', {
    findProjectItem: (n) => ({ itemId: 'PVTI_x', issueId: 'I_x', number: n, title: 'On board', url: 'u' }),
    findRepoIssueREST: () => { throw new Error('REST não deve ser chamado quando project ok'); },
  });

  assert.equal(result.source, 'project');
  assert.equal(result.itemId, 'PVTI_x', 'board consumers recebem o itemId');
});

test('numeric + project ok sem itemId (off-board) → source "repo", REST não chamado', () => {
  const result = resolveIssueRef('15', {
    findProjectItem: (n) => ({ itemId: null, issueId: 'I_x', number: n, title: 'Off board', url: 'u' }),
    findRepoIssueREST: () => { throw new Error('REST não deve ser chamado'); },
  });

  assert.equal(result.source, 'repo');
  assert.equal(result.itemId, null);
});

// ─── Não engolir erros: issue inexistente ─────────────────────────────────────

test('numeric + project retorna null (issue inexistente) → "não encontrada", sem REST', () => {
  let restCalled = 0;
  assert.throws(
    () => resolveIssueRef('999', {
      findProjectItem: () => null,
      findRepoIssueREST: () => { restCalled += 1; return null; },
    }),
    /não encontrada/,
  );
  assert.equal(restCalled, 0, 'REST não é chamado: project disse que a issue não existe');
});

test('numeric + project falha E REST falha → erro do REST é surfado (não engolido)', () => {
  assert.throws(
    () => resolveIssueRef('999', {
      findProjectItem: () => { throw SCOPE_ERR; },
      findRepoIssueREST: () => { throw new Error('Issue #999 não encontrada em acme/repo: HTTP 404'); },
    }),
    /não encontrada/,
  );
});

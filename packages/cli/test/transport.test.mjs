/**
 * test/transport.test.mjs — Testes puros do transporte fetch
 *
 * parseLinkNext é testável sem rede — lógica pura de parse de header.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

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

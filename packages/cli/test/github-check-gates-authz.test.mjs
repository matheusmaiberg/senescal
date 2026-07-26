/**
 * test/github-check-gates-authz.test.mjs — isTrustedAuthor (gate de autoria pré-shell)
 *
 * Fecha `gates-shell-sem-authz-issue-body` (.prismanage/falhas.md, P1): `check
 * gates` executava qualquer linha do bloco ```gates via shell sem checar quem
 * escreveu o corpo da issue. `isTrustedAuthor` é a função pura que decide se a
 * associação do autor é confiável o bastante — testável com literais, sem
 * mockar `gh`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isTrustedAuthor } from '../src/github/check/gates.mjs';

test('isTrustedAuthor: OWNER é confiável', () => {
  assert.equal(isTrustedAuthor('OWNER'), true);
});

test('isTrustedAuthor: MEMBER é confiável', () => {
  assert.equal(isTrustedAuthor('MEMBER'), true);
});

test('isTrustedAuthor: COLLABORATOR é confiável', () => {
  assert.equal(isTrustedAuthor('COLLABORATOR'), true);
});

test('isTrustedAuthor: NONE não é confiável', () => {
  assert.equal(isTrustedAuthor('NONE'), false);
});

test('isTrustedAuthor: CONTRIBUTOR não é confiável', () => {
  assert.equal(isTrustedAuthor('CONTRIBUTOR'), false);
});

test('isTrustedAuthor: undefined (fail-closed) não é confiável', () => {
  assert.equal(isTrustedAuthor(undefined), false);
});

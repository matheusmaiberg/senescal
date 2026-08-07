/**
 * Testes da decisão pura do hook anti-npm. Cobre os falsos-positivos/negativos
 * apontados no review: npm em prosa (mensagem de commit) NÃO bloqueia; exceções
 * não vazam entre segmentos encadeados.
 *
 * Origem do módulo: a migração p/ arquitetura modular de hooks (commit
 * 9731fff, PR #408) moveu o monólito `pretool-package-manager.mjs` para a
 * rule `rules/package-manager.mjs` — o contrato de decide() é o mesmo
 * ({ segment, use } | null).
 *
 * Rodar: node --test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decide } from '../templates/claude/hooks/rules/package-manager.mjs';

// ── deve BLOQUEAR (segmento de manager em posição de comando) ────────────────

const BLOCK = [
  'npm install',
  'npm ci',
  'npm i',
  'yarn add foo',
  'bun install',
  'npx cowsay hi',
  'npm run build',
  'cd packages/cli && npm install', // manager após && é posição de comando
  'npm install express && echo done',
  'npm link', // dev link não é install -g → bloqueado (dica: pnpm link --global)
];

for (const cmd of BLOCK) {
  test(`bloqueia: ${cmd}`, () => {
    const r = decide(cmd);
    assert.ok(r, `esperava DENY para: ${cmd}`);
    assert.match(r.use, /pnpm/);
  });
}

// ── deve PERMITIR ────────────────────────────────────────────────────────────

const ALLOW = [
  'pnpm install', //                              pnpm não é capturado
  'pnpm add foo',
  'npm install -g prismanage', //                 install global de ferramenta
  'npm i -g foo',
  'npm install --global bar',
  'npm publish', //                               release
  'yarn publish',
  'npx only-allow pnpm', //                       guard do preinstall
  'npm view prismanage version', //               read-only
  'npm ls', //                                    read-only
  'git commit -m "build: migra o monorepo de npm para pnpm"', // npm em PROSA
  'git commit -m "fix npm audit warning"',
  'echo "npm is deprecated here"',
  'git log --oneline', //                         irrelevante
  'npm install express && git config --global user.name X', // -g é de OUTRO segmento → npm install continua bloqueado...
];

// NOTA: o último caso é uma armadilha — o `npm install` DEVE ser bloqueado
// mesmo com `--global` num segmento posterior (não deve vazar). Tratado abaixo.
for (const cmd of ALLOW.slice(0, -1)) {
  test(`permite: ${cmd}`, () => {
    assert.equal(decide(cmd), null, `esperava ALLOW para: ${cmd}`);
  });
}

// ── não-vazamento de exceção entre segmentos (finding #2) ────────────────────

test('exceção de outro segmento NÃO desbloqueia npm local', () => {
  // --global pertence ao git config, não ao npm install → npm install é bloqueado.
  const r = decide('npm install express && git config --global user.name X');
  assert.ok(r, 'npm install deve ser bloqueado apesar do --global no git config');
});

test('npm install -g no MESMO segmento é permitido (install de ferramenta)', () => {
  assert.equal(decide('npm install -g prismanage && echo ok'), null);
});

// ── precisão token-based (refactor) ──────────────────────────────────────────

test('subshell (npm install) é bloqueado (parêntese é fronteira)', () => {
  const r = decide('(npm install)');
  assert.ok(r, 'npm dentro de subshell deve ser pego');
  assert.match(r.use, /pnpm/);
});

test('npm como ARGUMENTO de outro comando não dispara', () => {
  // npm não é a 1ª palavra de nenhum segmento → permitido.
  assert.equal(decide('which npm'), null);
  assert.equal(decide('rm -rf node_modules && echo "reinstale com pnpm not npm"'), null);
});

test('manager só no início do segmento — "foonpm install" não casa', () => {
  assert.equal(decide('foonpm install'), null); // primeira palavra é "foonpm", não "npm"
});

// ── regressão tokenizador #163 (literais entre aspas) ──────────────────────────
// Antes do tokenizador compartilhado, o `|` dentro das aspas do grep criava um
// segmento cuja 1ª palavra era `npx` → falso-positivo diário. Idem p/ literais em
// mensagem de commit. Aspas mascaradas ANTES de segmentar mata ambos.

test('#163: grep com alternation entre aspas NÃO dispara', () => {
  assert.equal(decide('grep -nE "foo|npx tsc" file.mjs'), null);
});

test('#163: npx/npm em mensagem de commit NÃO dispara', () => {
  assert.equal(decide('git commit -m "docs: npx no exemplo; npm tambem"'), null);
});

// ── entrada vazia/nula ───────────────────────────────────────────────────────

test('comando vazio/nulo → permitido (não lança)', () => {
  assert.equal(decide(''), null);
  assert.equal(decide(null), null);
  assert.equal(decide(undefined), null);
});

/**
 * Testes de process-detect.mjs.
 *
 * A detecção de processo real é impura (execSync CIM/ps) e depende do SO —
 * testar a função real em CI quebraria o hermetismo. Estes testes cobrem:
 *   - Helper puro `processListContainsNeedle` (matching normalizado sobre
 *     amostras CIM e wmic /format:list legado)
 *   - Contrato: `isSessionAlive` é função, retorna booleano
 *   - Edge cases de input: path vazio / nulo → true (fail-safe)
 *   - Integração fraca: em ambiente sem `claude` rodando, deve retornar
 *     false OU true (se o detector falhar) — nunca throw.
 *
 * O comportamento cross-platform (CIM/wmic vs ps+/proc) é validado manual no smoke
 * (`senescal agent sync prune --dry-run`).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isSessionAlive, processListContainsNeedle } from '../src/agent/lib/process-detect.mjs';

test('isSessionAlive: é função', () => {
  assert.equal(typeof isSessionAlive, 'function');
});

test('isSessionAlive: path nulo → true (fail-safe)', () => {
  assert.equal(isSessionAlive(null), true);
  assert.equal(isSessionAlive(undefined), true);
  assert.equal(isSessionAlive(''), true);
});

test('isSessionAlive: path inexistente não throw — retorna boolean', () => {
  // Caminho que não tem nenhum processo (altamente provável).
  const result = isSessionAlive('/tmp/this-path-does-not-exist-xyz-12345');
  assert.equal(typeof result, 'boolean');
});

test('processListContainsNeedle: é função pura exportada', () => {
  assert.equal(typeof processListContainsNeedle, 'function');
});

test('processListContainsNeedle: match exato em saída CIM (linhas de CommandLine)', () => {
  const cimOutput = [
    '"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\matheus\\worktrees\\issue-513 --resume',
    'C:\\Program Files\\nodejs\\node.exe',
    'node.exe C:\\outra\\worktree',
  ].join('\r\n');
  assert.equal(
    processListContainsNeedle(cimOutput, 'C:/Users/matheus/worktrees/issue-513', { caseInsensitive: true }),
    true,
  );
});

test('processListContainsNeedle: match em saída wmic /format:list (legado)', () => {
  const wmicOutput = [
    'CommandLine=node.exe C:\\Users\\matheus\\worktrees\\issue-513 --foo',
    'ExecutablePath=C:\\Program Files\\nodejs\\node.exe',
    '',
    'CommandLine=node.exe C:\\outra\\worktree',
    'ExecutablePath=C:\\Program Files\\nodejs\\node.exe',
    '',
  ].join('\r\n');
  assert.equal(
    processListContainsNeedle(wmicOutput, 'C:/Users/matheus/worktrees/issue-513', { caseInsensitive: true }),
    true,
  );
});

test('processListContainsNeedle: case-insensitive (estilo win32) e barras invertidas no output', () => {
  const output = 'NODE.EXE C:\\Users\\MATHEUS\\WorkTrees\\ISSUE-513';
  assert.equal(
    processListContainsNeedle(output, 'c:/users/matheus/worktrees/issue-513', { caseInsensitive: true }),
    true,
  );
  // needle com barras invertidas também normaliza
  assert.equal(
    processListContainsNeedle(output, 'C:\\Users\\matheus\\worktrees\\issue-513', { caseInsensitive: true }),
    true,
  );
  // Sem a opção (default), o mesmo par NÃO casa: caso diverge.
  assert.equal(
    processListContainsNeedle(output, 'c:/users/matheus/worktrees/issue-513'),
    false,
  );
});

test('processListContainsNeedle: default é case-sensitive (semântica Unix)', () => {
  const output = 'claude /tmp/Foo/issue-x';
  // needle com caso divergente NÃO casa no default
  assert.equal(processListContainsNeedle(output, '/tmp/foo'), false);
  // needle com caso exato casa
  assert.equal(processListContainsNeedle(output, '/tmp/Foo'), true);
  assert.equal(processListContainsNeedle(output, '/tmp/Foo/issue-x'), true);
});

test('processListContainsNeedle: needle ausente → false; output/needle vazios → false', () => {
  const output = 'node.exe C:\\Users\\matheus\\worktrees\\issue-999';
  assert.equal(processListContainsNeedle(output, 'C:/Users/matheus/worktrees/issue-513'), false);
  assert.equal(processListContainsNeedle('', 'C:/qualquer/coisa'), false);
  assert.equal(processListContainsNeedle(null, 'C:/qualquer/coisa'), false);
  assert.equal(processListContainsNeedle(undefined, 'C:/qualquer/coisa'), false);
  assert.equal(processListContainsNeedle(output, ''), false);
  assert.equal(processListContainsNeedle(output, null), false);
});

test('isSessionAlive: retorna boolean sempre (não throw mesmo com paths esquisitos)', () => {
  const weirdPaths = [
    'caminho com espaço',
    'path/with/slashes',
    'path\\with\\backslashes',
    '/path/with/quotes"weird',
    '/path/with/$dollar',
  ];
  for (const p of weirdPaths) {
    const result = isSessionAlive(p);
    assert.equal(typeof result, 'boolean', `path ${p} não retornou boolean`);
  }
});

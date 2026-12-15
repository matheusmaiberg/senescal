/**
 * test/list-view.test.mjs — _engine/list.mjs builder buildListLines (TG-06/VIEW-008).
 *
 * Contrato do playbook de #40: builder puro (sem IO) que ordena uma cópia por
 * (domain, action, subcommand) e monta a árvore domain→action→subcommand via
 * tree() do kit. Em pipe (default dos testes) sai sem ANSI e com indentação de
 * 2 espaços/nível: domínio nível 0, ação nível 1, subcomando nível 2 e, em
 * verbose com load_error, a mensagem como filho nível 3. Mesmo subcommand em
 * namespaces distintos permanece distinto. Vazio/não-array → [].
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildListLines } from '../src/_engine/list.mjs';

const FIXTURE = [
  { domain: 'github', action: 'check', subcommand: 'queue', description: 'Fila do pipeline' },
  { domain: 'agent', action: 'sync', subcommand: 'start', description: 'Cria worktree isolada' },
  { domain: 'agent', action: 'check', subcommand: 'status', description: 'Radar de colisão' },
  { domain: 'agent', action: 'check', subcommand: 'list', description: 'Lista agentes ativos' },
];

const EXPECTED_SNAPSHOT = [
  'agent',
  '  check',
  '    list — Lista agentes ativos',
  '    status — Radar de colisão',
  '  sync',
  '    start — Cria worktree isolada',
  'github',
  '  check',
  '    queue — Fila do pipeline',
];

test('buildListLines: snapshot pipe da hierarquia domain→action→subcommand', () => {
  assert.deepEqual(buildListLines(FIXTURE), EXPECTED_SNAPSHOT);
});

test('buildListLines: ordenação determinística com entrada embaralhada (e não muta a entrada)', () => {
  const shuffled = [FIXTURE[2], FIXTURE[0], FIXTURE[3], FIXTURE[1]];
  assert.deepEqual(buildListLines(shuffled), EXPECTED_SNAPSHOT);
  // A cópia ordenada não pode reordenar o array do chamador.
  assert.deepEqual(shuffled.map((c) => c.subcommand), ['status', 'queue', 'list', 'start']);
});

test('buildListLines: mesmo subcommand em namespaces distintos permanece distinto', () => {
  const lines = buildListLines([
    { domain: 'beta', action: 'run', subcommand: 'go', description: 'Beta run go' },
    { domain: 'alpha', action: 'run', subcommand: 'go', description: 'Alpha run go' },
    { domain: 'alpha', action: 'check', subcommand: 'go', description: 'Alpha check go' },
  ]);
  assert.deepEqual(lines, [
    'alpha',
    '  check',
    '    go — Alpha check go',
    '  run',
    '    go — Alpha run go',
    'beta',
    '  run',
    '    go — Beta run go',
  ]);
});

const WITH_ERROR = [
  {
    domain: 'docs',
    action: 'make',
    subcommand: 'broken',
    description: 'Quebrado',
    load_error: true,
    load_error_message: 'SyntaxError: unexpected token',
  },
];

test('buildListLines: load_error marca [load_error] sem verbose e omite a mensagem', () => {
  const lines = buildListLines(WITH_ERROR);
  assert.deepEqual(lines, ['docs', '  make', '    broken — Quebrado [load_error]']);
  assert.ok(!lines.some((line) => line.includes('SyntaxError')));
});

test('buildListLines: verbose põe a load_error_message como filho indentado (nível 3)', () => {
  const lines = buildListLines(WITH_ERROR, { verbose: true });
  assert.deepEqual(lines, [
    'docs',
    '  make',
    '    broken — Quebrado [load_error]',
    '      SyntaxError: unexpected token',
  ]);
});

test('buildListLines: verbose sem load_error_message não cria filho', () => {
  const lines = buildListLines(
    [{ domain: 'docs', action: 'make', subcommand: 'broken', load_error: true }],
    { verbose: true },
  );
  assert.deepEqual(lines, ['docs', '  make', '    broken [load_error]']);
});

test('buildListLines: sem descrição → sem sufixo (sem travessão)', () => {
  const lines = buildListLines([
    { domain: 'agent', action: 'check', subcommand: 'list', description: '' },
    { domain: 'agent', action: 'check', subcommand: 'nodesc' },
  ]);
  assert.deepEqual(lines, ['agent', '  check', '    list', '    nodesc']);
});

test('buildListLines: vazio ou não-array → []', () => {
  assert.deepEqual(buildListLines([]), []);
  assert.deepEqual(buildListLines(), []);
  assert.deepEqual(buildListLines(null), []);
  assert.deepEqual(buildListLines('agent/check/list'), []);
  assert.deepEqual(buildListLines({ domain: 'agent' }), []);
});

test('buildListLines: zero ANSI em pipe', () => {
  for (const lines of [buildListLines(FIXTURE), buildListLines(WITH_ERROR, { verbose: true })]) {
    for (const line of lines) {
      // eslint-disable-next-line no-control-regex -- o teste procura o escape para garantir ausência dele em pipe
      assert.ok(!/\x1b/.test(line), `ANSI inesperado em pipe: ${JSON.stringify(line)}`);
    }
  }
});

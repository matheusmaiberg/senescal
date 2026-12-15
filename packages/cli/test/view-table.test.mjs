/**
 * test/view-table.test.mjs — lib/view.mjs (componente table(), TG-02/VIEW-004).
 *
 * Contrato do playbook de #36: retorno string[] (1 linha por row + header),
 * alinhamento pela largura máxima de cada coluna, truncamento encolhendo a
 * coluna mais larga (mínimo 1, ellipsis '…'), newline→espaço, zero ANSI.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { table } from '../src/lib/view.mjs';

test('table: alinhamento left (default) pela largura máxima de cada coluna', () => {
  const lines = table(
    ['name', 'city'],
    [
      { name: 'Ana', city: 'SP' },
      { name: 'Bob', city: 'Recife' },
    ],
    { width: 80 },
  );
  // name: max(4,3,3)=4 · city: max(4,2,6)=6 · separador default '  '
  assert.deepEqual(lines, [
    'name  city',
    'Ana   SP',
    'Bob   Recife',
  ]);
});

test('table: alinhamento right pad à esquerda (e número vira string)', () => {
  const lines = table(
    [
      { key: 'n', title: 'N', align: 'right' },
      { key: 'label' },
    ],
    [
      { n: 1, label: 'a' },
      { n: 123, label: 'b' },
    ],
    { width: 80 },
  );
  // coluna n: max(1,1,3)=3
  assert.deepEqual(lines, [
    '  N  label',
    '  1  a',
    '123  b',
  ]);
});

test('table: alinhamento center, excesso ímpar vai para a direita', () => {
  const lines = table(
    [
      { key: 'x', title: 'X', align: 'center' },
      { key: 'y' },
    ],
    [
      { x: 'ab', y: '1' },
      { x: 'abcde', y: '2' },
    ],
    { width: 80 },
  );
  // coluna x: 5 · 'ab' diff 3 → 1 à esquerda + 2 à direita; 'X' diff 4 → 2+2
  assert.deepEqual(lines, [
    '  X    y',
    ' ab    1',
    'abcde  2',
  ]);
});

test('table: truncamento encolhe a coluna mais larga primeiro (mínimo preserva a menor)', () => {
  const lines = table(
    [
      { key: 'a', title: 'A' },
      { key: 'b', title: 'B' },
    ],
    [{ a: 'aaaaaaaaaa', b: 'bbb' }],
    { width: 10 },
  );
  // natural 10+3+2=15 > 10 → só a coluna 'a' (mais larga) encolhe: 10→5; 'b' intacta
  assert.deepEqual(lines, [
    'A      B',
    'aaaa…  bbb',
  ]);
  for (const line of lines) assert.ok(line.length <= 10, line);
  assert.ok(lines[1].includes('…'));
  assert.ok(lines[1].endsWith('bbb'));
});

test('table: truncamento com largura 1 usa o primeiro caractere (sem ellipsis)', () => {
  const lines = table([{ key: 'a' }], [{ a: 'abcdef' }], { width: 1 });
  assert.deepEqual(lines, ['a', 'a']);
});

test('table: header default usa title ?? key (string vira key+title)', () => {
  const lines = table(
    ['plain', { key: 'k' }, { key: 't', title: 'Título' }],
    [{ plain: '1', k: '2', t: '3' }],
    { width: 80 },
  );
  assert.equal(lines[0], 'plain  k  Título');
});

test('table: header:false suprime o título e ele não entra na largura natural', () => {
  const lines = table(
    [{ key: 'k', title: 'LONGTITLE' }],
    [{ k: 'x' }],
    { width: 80, header: false },
  );
  assert.deepEqual(lines, ['x']);
});

test('table: null/undefined viram célula vazia; número vira string', () => {
  const lines = table(
    [{ key: 'a' }, { key: 'b' }, { key: 'n' }],
    [{ a: null, b: undefined, n: 42 }],
    { width: 80 },
  );
  assert.deepEqual(lines, ['a  b  n', '      42']);
  assert.ok(!lines.join('\n').includes('null'));
  assert.ok(!lines.join('\n').includes('undefined'));
});

test('table: bordas — cols [] → []; rows [] → só header (ou [] com header:false)', () => {
  assert.deepEqual(table([], [{ a: '1' }]), []);
  assert.deepEqual(table(['a', 'b'], []), ['a  b']);
  assert.deepEqual(table(['a', 'b'], [], { header: false }), []);
});

test('table: newline/CR na célula viram espaço (contrato 1 linha por row)', () => {
  const lines = table(['v'], [{ v: 'a\nb\rc' }], { width: 80 });
  assert.deepEqual(lines, ['v', 'a b c']);
});

test('table: separator customizado entra entre colunas', () => {
  const lines = table(['a', 'b'], [{ a: '1', b: '2' }], { width: 80, separator: ' | ' });
  assert.deepEqual(lines, ['a | b', '1 | 2']);
});

test('table: zero ANSI e sem trailing spaces em nenhuma linha', () => {
  const lines = table(
    [
      { key: 'x', align: 'center' },
      { key: 'y', align: 'right' },
    ],
    [
      { x: 'ab', y: '' },
      { x: 'abcde', y: 'z' },
    ],
    { width: 80 },
  );
  // eslint-disable-next-line no-control-regex -- o teste assertivamente procura o escape ANSI para garantir ausência dele
  assert.ok(!/\x1b/.test(lines.join('\n')));
  for (const line of lines) assert.equal(line, line.trimEnd());
});

test('table: decisões tolerantes — align inválido cai p/ left; width inválido cai p/ default', () => {
  assert.deepEqual(
    table([{ key: 'a', align: 'middle' }], [{ a: 'xy' }], { width: 80 }),
    table(['a'], [{ a: 'xy' }], { width: 80 }),
  );
  const expected = table(['a'], [{ a: 'xy' }], { width: 80 });
  for (const width of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '80']) {
    assert.deepEqual(table(['a'], [{ a: 'xy' }], { width }), expected, `width=${String(width)}`);
  }
});

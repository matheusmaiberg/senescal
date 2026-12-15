/**
 * test/view-group-tree.test.mjs — lib/view.mjs (componentes group()/tree(),
 * TG-03/VIEW-005/006).
 *
 * Contrato do playbook de #37: retorno sempre string[]; group preserva a
 * ordem de 1ª aparição de grupos/itens, indent de 2, branco `''` só entre
 * grupos, chave null/undefined → `''` via String(key ?? '') com a linha do
 * rótulo MANTIDA (decisão travada aqui); tree usa conectores ├─/└─/│ em TTY
 * (default = useColor de colors.mjs, override por opts.connectors) e
 * indentação de 2/nível sem glifos em pipe.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { group, tree } from '../src/lib/view.mjs';

// ---------------------------------------------------------------- group

test('group: ordem de 1ª aparição dos grupos e dos itens dentro do grupo', () => {
  const lines = group(
    [
      { name: 'a', cat: 'X' },
      { name: 'b', cat: 'Y' },
      { name: 'c', cat: 'X' },
      { name: 'd', cat: 'Y' },
      { name: 'e', cat: 'Z' },
    ],
    'cat',
  );
  assert.deepEqual(lines, ['X', '  a', '  c', '', 'Y', '  b', '  d', '', 'Z', '  e']);
});

test('group: keyFn como função', () => {
  const lines = group(
    [
      { name: 'a', kind: 'fruta' },
      { name: 'b', kind: 'animal' },
      { name: 'c', kind: 'fruta' },
    ],
    (item) => item.kind.toUpperCase(),
  );
  assert.deepEqual(lines, ['FRUTA', '  a', '  c', '', 'ANIMAL', '  b']);
});

test('group: keyFn como string (nome da propriedade; chave não-string via String)', () => {
  const lines = group(
    [
      { name: 'a', n: 1 },
      { name: 'b', n: '1' },
      { name: 'c', n: 2 },
    ],
    'n',
  );
  // String(1) === String('1') → mesmo grupo; String(2) === '2'
  assert.deepEqual(lines, ['1', '  a', '  b', '', '2', '  c']);
});

test('group: indentação de 2 espaços em todo item (e nunca no título)', () => {
  const lines = group([{ name: 'a', g: 'G' }, { name: 'b', g: 'G' }], 'g');
  assert.deepEqual(lines, ['G', '  a', '  b']);
  for (const line of lines.slice(1)) assert.ok(line.startsWith('  '), line);
  assert.ok(!lines[0].startsWith(' '));
});

test('group: linha em branco só entre grupos — nunca antes do primeiro nem depois do último', () => {
  const lines = group(
    [{ name: 'a', g: 'A' }, { name: 'b', g: 'B' }, { name: 'c', g: 'C' }],
    'g',
  );
  assert.deepEqual(lines, ['A', '  a', '', 'B', '  b', '', 'C', '  c']);
  assert.notEqual(lines[0], '');
  assert.notEqual(lines[lines.length - 1], '');
  assert.equal(lines.filter((line) => line === '').length, 2);
});

test('group: format custom renderiza cada item', () => {
  const lines = group(
    [{ name: 'a', n: 3, g: 'G' }, { name: 'b', n: 5, g: 'G' }],
    'g',
    { format: (item) => `${item.name} (${item.n})` },
  );
  assert.deepEqual(lines, ['G', '  a (3)', '  b (5)']);
});

test('group: title custom renderiza o rótulo do grupo', () => {
  const lines = group(
    [{ name: 'a', g: 'X' }, { name: 'b', g: 'Y' }],
    'g',
    { title: (key) => `== ${key} ==` },
  );
  assert.deepEqual(lines, ['== X ==', '  a', '', '== Y ==', '  b']);
});

test('group: items vazio → []', () => {
  assert.deepEqual(group([], 'g'), []);
  assert.deepEqual(group([], () => 'G'), []);
});

test('group: item string com format default é ele mesmo', () => {
  const lines = group(['a', 'b'], () => 'G');
  assert.deepEqual(lines, ['G', '  a', '  b']);
});

test('group: format default cai em label ?? name ?? title ?? JSON.stringify(item)', () => {
  const lines = group(
    [
      { label: 'L', name: 'N', title: 'T', g: 'G' },
      { name: 'N2', title: 'T2', g: 'G' },
      { title: 'T3', g: 'G' },
      { x: 1, g: 'G' },
    ],
    'g',
  );
  assert.deepEqual(lines, ['G', '  L', '  N2', '  T3', '  {"x":1,"g":"G"}']);
});

test("group: format default de item null/undefined é '' (linha = só os 2 espaços do indent)", () => {
  // Trava o P2 do review de #37: JSON.stringify(null) === 'null' vazaria pelo
  // fallback se o early-return de nulo não precedesse o JSON. Sem trim no
  // group: a linha do item é '  ' + '' = dois espaços.
  const lines = group([null, undefined], () => 'G');
  assert.deepEqual(lines, ['G', '  ', '  ']);
});

test("group: chave vazia (null/undefined/'') via String(key ?? '') — linha '' do rótulo MANTIDA", () => {
  // Decisão travada: o grupo sem chave sai com título '' (linha vazia), como
  // qualquer outro grupo; null, undefined e '' colapsam no mesmo grupo ''.
  const lines = group(
    [
      { name: 'a', cat: null },
      { name: 'b', cat: 'X' },
      { name: 'c' },
      { name: 'd', cat: '' },
    ],
    'cat',
  );
  assert.deepEqual(lines, ['', '  a', '  c', '  d', '', 'X', '  b']);

  const viaFn = group(
    [{ name: 'a' }, { name: 'b' }],
    (item) => (item.name === 'a' ? null : undefined),
  );
  assert.deepEqual(viaFn, ['', '  a', '  b']);
});

test('group: retorno é sempre string[] e ANSI-free', () => {
  const lines = group([{ name: 'a', g: 'G' }], 'g');
  assert.ok(Array.isArray(lines));
  for (const line of lines) assert.equal(typeof line, 'string');
  // eslint-disable-next-line no-control-regex -- o teste procura o escape para garantir ausência dele
  assert.ok(!/\x1b/.test(lines.join('\n')));
});

// ----------------------------------------------------------------- tree

const SAMPLE = [
  {
    label: 'root-a',
    children: [
      { label: 'a1', children: [{ label: 'a1i' }, { label: 'a1ii' }] },
      { label: 'a2' },
    ],
  },
  { label: 'root-b', children: [{ label: 'b1' }] },
];

test('tree conectores: 3 níveis com ├─/└─/│ nas posições certas; último sem continuação vertical', () => {
  const lines = tree(SAMPLE, { connectors: true });
  assert.deepEqual(lines, [
    '├─ root-a',
    '│   ├─ a1',
    '│   │   ├─ a1i',
    '│   │   └─ a1ii',
    '│   └─ a2',
    '└─ root-b',
    '    └─ b1',
  ]);
  // Último filho (a2) não continua a vertical do nível de root-a: prefixo '│   └─ ',
  // e os filhos de root-b (última raiz) começam com 4 espaços, sem '│'.
  assert.ok(lines[4].startsWith('│   └─ '));
  assert.ok(lines[6].startsWith('    └─ '));
  assert.ok(!lines[6].startsWith('│'));
});

test('tree pipe: connectors:false indenta 2/nível, sem glifos, último = não-último', () => {
  const lines = tree(SAMPLE, { connectors: false });
  assert.deepEqual(lines, [
    'root-a',
    '  a1',
    '    a1i',
    '    a1ii',
    '  a2',
    'root-b',
    '  b1',
  ]);
  for (const line of lines) assert.ok(!/[├└│─]/.test(line), line);
});

test('tree pipe: default sem opts (runner em pipe) é idêntico ao modo indentado, sem glifos', () => {
  const byDefault = tree(SAMPLE);
  assert.deepEqual(byDefault, tree(SAMPLE, { connectors: false }));
  for (const line of byDefault) assert.ok(!/[├└│─]/.test(line), line);
});

test('tree: folha string equivale a { label: string }', () => {
  assert.deepEqual(tree(['a', 'b'], { connectors: false }), ['a', 'b']);
  assert.deepEqual(tree([{ label: 'a' }, { label: 'b' }], { connectors: false }), ['a', 'b']);
  assert.deepEqual(tree(['a', { label: 'b', children: ['c'] }], { connectors: true }), [
    '├─ a',
    '└─ b',
    '    └─ c',
  ]);
});

test('tree: children vazio/ausente é folha', () => {
  assert.deepEqual(tree([{ label: 'a', children: [] }], { connectors: false }), ['a']);
  assert.deepEqual(tree([{ label: 'a', children: [] }], { connectors: true }), ['└─ a']);
  assert.deepEqual(tree([{ label: 'a' }], { connectors: true }), ['└─ a']);
});

test('tree: nodes vazio → [] (nos dois modos)', () => {
  assert.deepEqual(tree([]), []);
  assert.deepEqual(tree([], { connectors: true }), []);
  assert.deepEqual(tree([], { connectors: false }), []);
});

test('tree: retorno é sempre string[] e ANSI-free', () => {
  for (const lines of [tree(SAMPLE, { connectors: true }), tree(SAMPLE), tree(SAMPLE, { connectors: false })]) {
    assert.ok(Array.isArray(lines));
    for (const line of lines) assert.equal(typeof line, 'string');
    // eslint-disable-next-line no-control-regex -- o teste procura o escape para garantir ausência dele
    assert.ok(!/\x1b/.test(lines.join('\n')));
  }
});

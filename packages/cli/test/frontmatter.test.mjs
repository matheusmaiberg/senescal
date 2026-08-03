/**
 * test/frontmatter.test.mjs — parser de frontmatter compartilhado.
 *
 * Cobre o contrato canônico de parseFrontmatter() e expandDottedKeys().
 * Garante compat com o formato usado em personas (multi-line |, arrays JSON)
 * E em instructions (arrays implícitos, coerção de tipo).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter, parseValue, expandDottedKeys } from '../src/lib/frontmatter.mjs';

test('parseFrontmatter: extrai meta e body de um .md simples', () => {
  const { meta, body } = parseFrontmatter(
    '---\nname: x\nversion: 2\n---\nbody here',
    'test',
  );
  assert.equal(meta.name, 'x');
  assert.equal(meta.version, 2);
  assert.equal(body.trim(), 'body here');
});

test('parseFrontmatter: multi-line com | (description longa)', () => {
  const raw = [
    '---',
    'name: github-implementor',
    'description: |',
    '  Subagente que implementa.',
    '  Segunda linha.',
    'color: purple',
    '---',
    'corpo',
  ].join('\n');
  const { meta, body } = parseFrontmatter(raw, 'test');
  assert.equal(meta.name, 'github-implementor');
  assert.equal(meta.description, 'Subagente que implementa.\nSegunda linha.');
  assert.equal(meta.color, 'purple');
  assert.equal(body.trim(), 'corpo');
});

test('parseFrontmatter: array JSON com aspas (tools)', () => {
  const raw = '---\ntools: ["Read", "Write", "Edit"]\n---\n';
  const { meta } = parseFrontmatter(raw, 'test');
  assert.deepStrictEqual(meta.tools, ['Read', 'Write', 'Edit']);
});

test('parseFrontmatter: array vazio', () => {
  const { meta } = parseFrontmatter('---\nempty: []\n---\n', 'test');
  assert.deepStrictEqual(meta.empty, []);
});

test('parseFrontmatter: coerção de literais (bool/null/number)', () => {
  const { meta } = parseFrontmatter(
    '---\nflag: true\nother: false\nnothing: null\ncount: 42\n---\n',
    'test',
  );
  assert.equal(meta.flag, true);
  assert.equal(meta.other, false);
  assert.equal(meta.nothing, null);
  assert.equal(meta.count, 42);
});

test('parseFrontmatter: array implícito com vírgula (compat instructions)', () => {
  const { meta } = parseFrontmatter('---\nlist: a, b, c\n---\n', 'test');
  assert.deepStrictEqual(meta.list, ['a', 'b', 'c']);
});

test('parseFrontmatter: string single-value (não vira array)', () => {
  const { meta } = parseFrontmatter('---\nname: x\n---\n', 'test');
  assert.equal(meta.name, 'x');
  assert.ok(!Array.isArray(meta.name));
});

test('parseFrontmatter: comentários no frontmatter são ignorados', () => {
  const raw = '---\n# comment\nname: x\n# another\nversion: 1\n---\n';
  const { meta } = parseFrontmatter(raw, 'test');
  assert.equal(meta.name, 'x');
  assert.equal(meta.version, 1);
  assert.equal(Object.keys(meta).length, 2);
});

test('parseFrontmatter: sem delimitador → throw', () => {
  assert.throws(
    () => parseFrontmatter('sem frontmatter aqui', 'test'),
    /inválido/,
  );
});

test('parseFrontmatter: linha inválida no frontmatter → throw', () => {
  assert.throws(
    () => parseFrontmatter('---\nname: ok\nlinha-sem-colon\n---\nbody', 'test'),
    /linha inválida/,
  );
});

test('parseFrontmatter: raw não-string → throw', () => {
  assert.throws(
    () => parseFrontmatter(42, 'test'),
    /raw deve ser string/,
  );
});


test('parseFrontmatter: tokens {{REPO}} são preservados (não interpretados)', () => {
  const { meta } = parseFrontmatter(
    '---\ndesc: {{REPO}} is great\n---\n',
    'test',
  );
  // desc tem vírgula? não. É scalar.
  // Na verdade: '{{REPO}} is great' tem espaços mas não tem vírgula nem aspas.
  // Como o parser não tem valor multi-line, vira string.
  assert.equal(meta.desc, '{{REPO}} is great');
});

// ── expandDottedKeys ───────────────────────────────────────────────────────

test('expandDottedKeys: vars.required vira objeto aninhado', () => {
  const flat = { 'vars.required': 'task', 'vars.optional': 'ctx', name: 'x' };
  const meta = expandDottedKeys(flat, 'test');
  assert.deepStrictEqual(meta.vars, { required: 'task', optional: 'ctx' });
  assert.equal(meta.name, 'x');
});

test('expandDottedKeys: conflito de tipo → throw', () => {
  const flat = { a: 1, 'a.b': 2 };
  assert.throws(
    () => expandDottedKeys(flat, 'test'),
    /conflito de tipo/,
  );
});

// ── parseValue (exposto pra testes granulares) ────────────────────────────

test('parseValue: string quoted com vírgula não vira array', () => {
  assert.equal(parseValue('"a, b, c"', 'test'), 'a, b, c');
});

test('parseValue: array JSON com strings quoted', () => {
  assert.deepStrictEqual(parseValue('["Read", "Write"]', 'test'), ['Read', 'Write']);
});

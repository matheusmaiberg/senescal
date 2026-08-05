/**
 * test/personas-resolver.test.mjs — merge de extends em memória.
 *
 * Puro: sem I/O. Testa union, merge, cycle detection, compat retro.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolvePersona,
  unionArrays,
  detectCycle,
} from '../src/lib/personas-resolver.mjs';

test('unionArrays: merge sem duplicatas preservando ordem', () => {
  assert.deepStrictEqual(
    unionArrays(['Read', 'Glob'], ['Write', 'Read', 'Edit']),
    ['Read', 'Glob', 'Write', 'Edit'],
  );
});

test('unionArrays: lida com null/undefined/single-value', () => {
  assert.deepStrictEqual(unionArrays(null, ['a']), ['a']);
  assert.deepStrictEqual(unionArrays(['a'], null), ['a']);
  assert.deepStrictEqual(unionArrays('a', 'b'), ['a', 'b']);
  assert.deepStrictEqual(unionArrays(undefined, undefined), []);
});

test('resolvePersona: sem extends → compat retro (cópia rasa)', () => {
  const persona = {
    meta: { name: 'x', description: 'd', tools: ['Read'] },
    body: 'corpo',
  };
  const resolved = resolvePersona(persona, new Map());
  assert.equal(resolved.meta.name, 'x');
  assert.equal(resolved.meta.description, 'd');
  assert.deepStrictEqual(resolved.meta.tools, ['Read']);
  assert.equal(resolved.body, 'corpo');
  // Não é a mesma referência (cópia)
  assert.notEqual(resolved.meta, persona.meta);
});

test('resolvePersona: merge com base — tools é union', () => {
  const base = {
    meta: { name: '_base/impl', tools: ['Read', 'Glob', 'Grep'], color: 'gray' },
    body: 'base body',
  };
  const concrete = {
    meta: { name: 'impl', extends: '_base/impl', tools: ['Write', 'Edit'], color: 'purple' },
    body: 'concrete body',
  };
  const bases = new Map([['_base/impl', base]]);
  const resolved = resolvePersona(concrete, bases);

  // tools: union
  assert.deepStrictEqual(resolved.meta.tools, ['Read', 'Glob', 'Grep', 'Write', 'Edit']);
  // color: override (concreta vence)
  assert.equal(resolved.meta.color, 'purple');
  // name: override
  assert.equal(resolved.meta.name, 'impl');
  // extends: não propaga
  assert.equal(resolved.meta.extends, undefined);
  assert.ok(!('extends' in resolved.meta));
});

test('resolvePersona: body é prepend (base primeiro)', () => {
  const base = { meta: { name: '_base/b' }, body: '# Base\n\nConteúdo da base.' };
  const concrete = { meta: { name: 'c', extends: '_base/b' }, body: '# Concreta\n\nConteúdo próprio.' };
  const bases = new Map([['_base/b', base]]);
  const resolved = resolvePersona(concrete, bases);

  assert.match(resolved.body, /^# Base/);
  assert.match(resolved.body, /Conteúdo da base\.\n\n# Concreta/);
  assert.match(resolved.body, /Conteúdo próprio\.$/);
});

test('resolvePersona: base inexistente → throw', () => {
  const concrete = { meta: { name: 'c', extends: '_base/missing' }, body: '' };
  assert.throws(
    () => resolvePersona(concrete, new Map()),
    /base inexistente "_base\/missing"/,
  );
});

test('resolvePersona: demais campos do frontmatter — override', () => {
  const base = {
    meta: { name: '_base/b', description: 'base desc', custom: 'from-base', prismanage_version: '1.0.0' },
    body: 'b',
  };
  const concrete = {
    meta: { name: 'c', extends: '_base/b', description: 'concrete desc', color: 'red', agent_revision: 3 },
    body: 'c',
  };
  const bases = new Map([['_base/b', base]]);
  const resolved = resolvePersona(concrete, bases);

  assert.equal(resolved.meta.description, 'concrete desc'); // override
  assert.equal(resolved.meta.custom, 'from-base'); // herdado
  assert.equal(resolved.meta.color, 'red'); // concreto
  assert.equal(resolved.meta.agent_revision, 3); // concreto
  assert.equal(resolved.meta.prismanage_version, '1.0.0'); // herdado
});

// ── detectCycle ────────────────────────────────────────────────────────────

test('detectCycle: sem ciclo → null', () => {
  const persona = { meta: { name: 'c', extends: '_base/b' }, body: '' };
  const bases = new Map([['_base/b', { meta: { name: '_base/b' }, body: '' }]]);
  assert.equal(detectCycle(persona, bases), null);
});

test('detectCycle: ciclo A → B → A → retorna ciclo', () => {
  const a = { meta: { name: 'a', extends: 'b' }, body: '' };
  const b = { meta: { name: 'b', extends: 'a' }, body: '' };
  const bases = new Map([['b', b], ['a', a]]);
  const cycle = detectCycle(a, bases);
  assert.ok(cycle);
  assert.ok(cycle.includes('a'));
  assert.ok(cycle.includes('b'));
});

test('detectCycle: persona sem extends → null', () => {
  const persona = { meta: { name: 'a' }, body: '' };
  assert.equal(detectCycle(persona, new Map()), null);
});

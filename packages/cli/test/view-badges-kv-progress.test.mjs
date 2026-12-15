/**
 * test/view-badges-kv-progress.test.mjs — lib/view.mjs (badges/kv/progress,
 * TG-04/VIEW-007).
 *
 * Sem PTY no ambiente de teste: a cor dos badges em pipe já sai crua do
 * `tone` (travado na TG-01) e o modo barra do progress é forçado via
 * `opts.bar`; o default é exercitado assumindo o runner em pipe, como em
 * view-group-tree.test.mjs.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { badges, kv, progress } from '../src/lib/view.mjs';

// ----------------------------------------------------------------- badges

test('badges: strings viram [label] numa linha só, junção com um espaço', () => {
  assert.deepEqual(badges(['a', 'b']), ['[a] [b]']);
  assert.deepEqual(badges(['solo']), ['[solo]']);
});

test('badges: objetos com cada tom válido mapeiam p/ texto [label] idêntico em pipe, sem ANSI', () => {
  for (const name of ['danger', 'warn', 'ok', 'muted', 'accent']) {
    const lines = badges([{ label: 'x', tone: name }]);
    assert.deepEqual(lines, ['[x]'], name);
    // eslint-disable-next-line no-control-regex -- o teste procura o escape para garantir ausência dele em pipe
    assert.ok(!/\x1b/.test(lines.join('\n')), name);
  }
  // Mistura string (sem tom) + objeto com tom + objeto sem tone.
  assert.deepEqual(badges(['a', { label: 'b', tone: 'ok' }, { label: 'c' }]), ['[a] [b] [c]']);
});

test('badges: tom desconhecido é tolerante — sem cor, sem lançar', () => {
  assert.deepEqual(badges([{ label: 'x', tone: 'neon' }]), ['[x]']);
  // Nomes herdados do protótipo não são tons: também caem no "sem cor".
  assert.deepEqual(badges([{ label: 'x', tone: 'constructor' }]), ['[x]']);
  assert.deepEqual(badges([{ label: 'x', tone: 'toString' }]), ['[x]']);
});

test('badges: label não-string vira String(label ?? "")', () => {
  assert.deepEqual(badges([{ label: 42 }]), ['[42]']);
  assert.deepEqual(badges([{ label: null }, {}]), ['[] []']);
});

test('badges: vazio → [] (nenhuma linha, não [""])', () => {
  assert.deepEqual(badges([]), []);
});

test('badges: separator custom junta os selos', () => {
  assert.deepEqual(badges(['a', 'b'], { separator: ' | ' }), ['[a] | [b]']);
  assert.deepEqual(badges(['a', 'b'], { separator: '' }), ['[a][b]']);
});

// ----------------------------------------------------------------- kv

test('kv: pares — uma linha por entrada, chave padEnd até a maior chave', () => {
  assert.deepEqual(kv([['a', 1], ['long', 2]]), ['a   : 1', 'long: 2']);
  assert.deepEqual(kv([['only', 'v']]), ['only: v']);
});

test('kv: objeto — ordem de inserção (Object.entries), mesmo alinhamento', () => {
  assert.deepEqual(kv({ a: 1, long: 2 }), ['a   : 1', 'long: 2']);
  assert.deepEqual(kv({ b: 'x', a: 'y' }), ['b: x', 'a: y']);
});

test('kv: null/undefined viram "" (mantém o separator); número vira string', () => {
  assert.deepEqual(kv([['k', null], ['n', 42], ['u', undefined]]), ['k: ', 'n: 42', 'u: ']);
});

test('kv: newline/CR na chave ou no valor viram espaço (contrato 1-linha)', () => {
  assert.deepEqual(kv([['a\nb', 'x\ry']]), ['a b: x y']);
});

test('kv: separator custom; vazio ([] e {}) → []', () => {
  assert.deepEqual(kv([['a', 1], ['long', 2]], { separator: '=' }), ['a   =1', 'long=2']);
  assert.deepEqual(kv([]), []);
  assert.deepEqual(kv({}), []);
});

// ----------------------------------------------------------------- progress

test('progress pipe: formato exato x% (c/t), incl. 0/0 e arredondamento', () => {
  assert.deepEqual(progress(0, 0, { bar: false }), ['0% (0/0)']);
  assert.deepEqual(progress(1, 3, { bar: false }), ['33% (1/3)']);
  assert.deepEqual(progress(2, 3, { bar: false }), ['67% (2/3)']);
  assert.deepEqual(progress(3, 3, { bar: false }), ['100% (3/3)']);
  assert.deepEqual(progress(1, 2, { bar: false }), ['50% (1/2)']);
});

test('progress barra: barra █/░ na proporção (via pct) + sufixo x% (c/t)', () => {
  // 1/2: pct 50, filled round(50/100*20)=10.
  assert.deepEqual(progress(1, 2, { bar: true }), [`${'█'.repeat(10)}${'░'.repeat(10)} 50% (1/2)`]);
  // 1/3: pct 33, filled round(33/100*20)=7.
  assert.deepEqual(progress(1, 3, { bar: true }), [`${'█'.repeat(7)}${'░'.repeat(13)} 33% (1/3)`]);
  // 0/0: pct 0, barra vazia no width default 20.
  assert.deepEqual(progress(0, 0, { bar: true }), [`${'░'.repeat(20)} 0% (0/0)`]);
  // Barra é texto puro: sem ANSI.
  const lines = progress(1, 2, { bar: true });
  // eslint-disable-next-line no-control-regex -- o teste procura o escape para garantir ausência dele
  assert.ok(!/\x1b/.test(lines.join('\n')));
});

test('progress: barWidth custom vale, fracionário floor, inválido → 20', () => {
  assert.deepEqual(progress(1, 4, { bar: true, barWidth: 10 }), [
    `${'█'.repeat(3)}${'░'.repeat(7)} 25% (1/4)`,
  ]);
  // 10.9 → floor 10: filled round(25/100*10)=round(2.5)=3 (JS arredonda .5 p/ cima).
  assert.deepEqual(progress(1, 4, { bar: true, barWidth: 10.9 }), [
    `${'█'.repeat(3)}${'░'.repeat(7)} 25% (1/4)`,
  ]);
  for (const invalid of [0, -3, NaN, '10']) {
    assert.deepEqual(
      progress(1, 2, { bar: true, barWidth: invalid }),
      [`${'█'.repeat(10)}${'░'.repeat(10)} 50% (1/2)`],
      String(invalid),
    );
  }
});

test('progress: clamp done em [0, total]; negativos e NaN normalizam p/ 0', () => {
  assert.deepEqual(progress(10, 4, { bar: false }), ['100% (4/4)']);
  assert.deepEqual(progress(-2, 4, { bar: false }), ['0% (0/4)']);
  assert.deepEqual(progress(2, -4, { bar: false }), ['0% (0/0)']);
  assert.deepEqual(progress(NaN, NaN, { bar: false }), ['0% (0/0)']);
  assert.deepEqual(progress(1, NaN, { bar: false }), ['0% (0/0)']);
  assert.deepEqual(progress(NaN, 5, { bar: false }), ['0% (0/5)']);
  assert.deepEqual(progress('2', '4', { bar: false }), ['0% (0/0)']);
});

test('progress: fracionários de done/total sofrem floor antes do pct', () => {
  assert.deepEqual(progress(1.9, 3.9, { bar: false }), ['33% (1/3)']);
});

test('progress: default sem opts em pipe ≡ bar:false', () => {
  assert.deepEqual(progress(1, 3), progress(1, 3, { bar: false }));
  assert.deepEqual(progress(1, 3), ['33% (1/3)']);
});

test('badges/kv/progress: retorno é sempre string[]', () => {
  for (const lines of [badges(['a']), kv({ a: 1 }), progress(1, 2), progress(1, 2, { bar: true })]) {
    assert.ok(Array.isArray(lines));
    for (const line of lines) assert.equal(typeof line, 'string');
  }
});

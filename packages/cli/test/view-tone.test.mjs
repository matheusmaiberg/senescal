/**
 * test/view-tone.test.mjs — lib/view.mjs (tone semântico, TG-01/VIEW-001) e a
 * seam pura de lib/colors.mjs.
 *
 * Sem PTY no ambiente de teste: o modo-cor é exercitado via seam
 * (`resolveUseColor` + `makeTone(enabled)`), não pelo `tone` de import-time.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { tone, makeTone } from '../src/lib/view.mjs';
import {
  blue,
  gray,
  green,
  makePaint,
  red,
  resolveUseColor,
  useColor,
  yellow,
} from '../src/lib/colors.mjs';

const TONES = [
  ['danger', 31],
  ['warn', 33],
  ['ok', 32],
  ['muted', 90],
  ['accent', 34],
];

test('tone: chaves exatas danger/warn/ok/muted/accent', () => {
  assert.deepEqual(Object.keys(tone), ['danger', 'warn', 'ok', 'muted', 'accent']);
});

test('resolveUseColor: tabela-verdade (TTY estrito + NO_COLOR)', () => {
  assert.equal(resolveUseColor({ isTTY: true, noColor: undefined }), true);
  // `!process.env.NO_COLOR` no original: string vazia conta como ausente.
  assert.equal(resolveUseColor({ isTTY: true, noColor: '' }), true);
  assert.equal(resolveUseColor({ isTTY: true, noColor: '1' }), false);
  assert.equal(resolveUseColor({ isTTY: false, noColor: undefined }), false);
  assert.equal(resolveUseColor({ isTTY: false, noColor: '1' }), false);
  assert.equal(resolveUseColor({}), false);
  assert.equal(resolveUseColor(), false);
  assert.equal(resolveUseColor(null), false);
  // Comparação estrita `=== true` do original: truthy não basta.
  assert.equal(resolveUseColor({ isTTY: 1, noColor: undefined }), false);
});

test('tons em modo-cor via seam: códigos ANSI certos', () => {
  const colored = makeTone(resolveUseColor({ isTTY: true, noColor: undefined }));
  for (const [name, code] of TONES) {
    assert.equal(colored[name]('x'), `\x1b[${code}mx\x1b[0m`, name);
  }
  // E via enabled direto (mesma factory).
  const direct = makeTone(true);
  for (const [name, code] of TONES) {
    assert.equal(direct[name]('x'), `\x1b[${code}mx\x1b[0m`, name);
  }
});

test('tons fora de TTY (pipe): string crua, sem escapes', () => {
  const piped = makeTone(resolveUseColor({ isTTY: false, noColor: undefined }));
  for (const [name] of TONES) assert.equal(piped[name]('x'), 'x', name);
  const noIsTTY = makeTone(resolveUseColor({}));
  for (const [name] of TONES) assert.equal(noIsTTY[name]('x'), 'x', name);
});

test('tons com TTY + NO_COLOR: string crua', () => {
  const noColor = makeTone(resolveUseColor({ isTTY: true, noColor: '1' }));
  for (const [name] of TONES) assert.equal(noColor[name]('x'), 'x', name);
});

test('makePaint: parametrizada pelo enabled e pelo código', () => {
  assert.equal(makePaint(true, 31)('x'), '\x1b[31mx\x1b[0m');
  assert.equal(makePaint(false, 31)('x'), 'x');
  assert.equal(makePaint(false, 31)(42), '42');
});

test('exports atuais de colors.mjs: comportamento idêntico ao tone/useColor', () => {
  // Identidade por referência: em pipe todos devolvem 'x', então igualdade de
  // saída sozinha deixaria passar um swap hipotético no mapeamento de `tone`.
  assert.strictEqual(tone.danger, red);
  assert.strictEqual(tone.warn, yellow);
  assert.strictEqual(tone.ok, green);
  assert.strictEqual(tone.muted, gray);
  assert.strictEqual(tone.accent, blue);
  assert.equal(red('x'), tone.danger('x'));
  assert.equal(yellow('x'), tone.warn('x'));
  assert.equal(green('x'), tone.ok('x'));
  assert.equal(gray('x'), tone.muted('x'));
  assert.equal(blue('x'), tone.accent('x'));
  assert.equal(
    useColor,
    resolveUseColor({ isTTY: process.stdout.isTTY, noColor: process.env.NO_COLOR }),
  );
  // `tone` padrão = factory no enabled de import-time.
  const fallback = makeTone();
  for (const [name] of TONES) assert.equal(fallback[name]('x'), tone[name]('x'), name);
});

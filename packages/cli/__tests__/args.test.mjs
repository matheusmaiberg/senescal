import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, parseGlobalArgs } from '../src/lib/args.mjs';

describe('args parser', () => {
  it('separa flags e posicionais', () => {
    const r = parseArgs(['foo', '--bar', 'baz', '--flag']);
    assert.deepEqual(r.positional, ['foo']);
    assert.equal(r.flags.bar, 'baz');
    assert.equal(r.flags.flag, true);
  });

  it('normaliza booleanos explicitos e dry-run', () => {
    const r = parseArgs(['--dry-run=true', '--json=false']);
    assert.equal(r.flags['dry-run'], true);
    assert.equal(r.dryRun, true);
    assert.equal(r.flags.json, false);
  });

  it('rejeita flags duplicadas por padrao', () => {
    assert.throws(() => parseArgs(['--foo', 'a', '--foo', 'b']), /duplicada/);
  });

  it('permite duplicatas quando configurado', () => {
    const r = parseArgs(['--foo', 'a', '--foo', 'b'], { allowDuplicates: true });
    assert.deepEqual(r.flags.foo, ['a', 'b']);
  });

  it('trata valores negativos como posicionais', () => {
    const r = parseArgs(['-1', '-42']);
    assert.deepEqual(r.positional, ['-1', '-42']);
  });

  it('respeita terminador --', () => {
    const r = parseArgs(['--flag', '--', '--not-flag', 'value']);
    assert.equal(r.flags.flag, true);
    assert.deepEqual(r.positional, ['--not-flag', 'value']);
  });

  it('parseGlobalArgs extrai dryRun e json', () => {
    const r = parseGlobalArgs(['--dry-run', '--json', 'extra']);
    assert.equal(r.dryRun, true);
    assert.equal(r.json, true);
    assert.deepEqual(r.rest, ['extra']);
  });
});

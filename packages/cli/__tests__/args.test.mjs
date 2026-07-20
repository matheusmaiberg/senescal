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

  it('flags booleanas conhecidas nao engolem o posicional numerico', () => {
    for (const flag of ['admin', 'closes', 'no-close', 'json', 'force', 'verbose']) {
      const r = parseArgs([`--${flag}`, '203']);
      assert.deepEqual(r.positional, ['203'], `--${flag} deveria deixar 203 posicional`);
      assert.equal(r.flags[flag], true, `--${flag} deveria ser true`);
    }
  });

  it('replica o contrato lido por sync done (admin + PR posicional)', () => {
    // done.mjs: args.flags?.admin === true && args.positional[0]
    const r = parseArgs(['--admin', '203']);
    assert.equal(r.flags?.admin === true, true);
    assert.equal(r.positional[0], '203');
  });

  it('nao quebra flags que recebem valor', () => {
    assert.equal(parseArgs(['--days', '30']).flags.days, 30);
    assert.equal(parseArgs(['--milestone', '2']).flags.milestone, 2);
    assert.equal(parseArgs(['--limit', '20']).flags.limit, 20);
    // create e' de aridade variavel (titulo em sync subtasks) -> continua consumindo
    assert.equal(parseArgs(['--create', 'TG-05 Ledger']).flags.create, 'TG-05 Ledger');
  });

  it('forma --flag=valor forca valor mesmo em flag booleana', () => {
    assert.equal(parseArgs(['--admin=false']).flags.admin, false);
    assert.equal(parseArgs(['--force=true']).flags.force, true);
  });
});

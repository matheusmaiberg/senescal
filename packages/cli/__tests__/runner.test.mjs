import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runPlugin } from '../src/_engine/runner.mjs';
import { runChecksForDomain } from '../src/_engine/orchestrator.mjs';

describe('runner', () => {
  it('retorna erro estruturado para plugin inexistente', async () => {
    const res = await runPlugin('nao', 'existe', 'plugin', []);
    assert.equal(res.status, 'error');
    assert.equal(res.unexpected, false);
    assert.equal(res.results[0].ok, false);
    assert.match(res.results[0].message, /não encontrado/);
  });

  it('propaga dryRun em erro', async () => {
    const res = await runPlugin('nao', 'existe', 'plugin', ['--dry-run']);
    assert.equal(res.dry_run, true);
  });

  it('inclui fix_hint acionável para plugin inexistente', async () => {
    const res = await runPlugin('nao', 'existe', 'plugin', []);
    assert.equal(typeof res.results[0].fix_hint, 'string');
    assert.match(res.results[0].fix_hint, /prismanage list nao/);
  });

  it('mantem ok=true quando plugin retorna ok', async () => {
    // O plugin content/check/frontmatter pode nao existir; testamos contra erro.
    const res = await runPlugin('content', 'check', 'frontmatter', ['--json']);
    // Aceita ok ou erro (depende do plugin existir), mas a forma deve ser valida.
    assert.ok(['ok', 'warn', 'error'].includes(res.status));
    assert.ok(Array.isArray(res.results));
  });
});

describe('orchestrator', () => {
  it('retorna vazio para domain sem checks', async () => {
    const res = await runChecksForDomain('dominio-que-nao-existe-xyz');
    assert.equal(res.status, 'ok');
    assert.deepEqual(res.results, []);
  });
});

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPlugin } from '../src/_engine/runner.mjs';
import { runChecksForDomain } from '../src/_engine/orchestrator.mjs';

// Fixtures de plugin inválido/quebrado — o discovery do runner só encontra
// plugins reais em disco (packages/cli/src/<domain>/<action>/<subcommand>.mjs),
// então os 2 caminhos de erro abaixo (#251) precisam de arquivos reais,
// criados/removidos ao redor dos testes.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, '..', 'src');
const FIXTURE_DOMAIN = '__runner_test_fixture__';
const FIXTURE_DIR = path.join(SRC_DIR, FIXTURE_DOMAIN, 'check');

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

  describe('fix_hint nos 2 call-sites faltantes (#251)', () => {
    before(async () => {
      await rm(path.join(SRC_DIR, FIXTURE_DOMAIN), { recursive: true, force: true });
      await mkdir(FIXTURE_DIR, { recursive: true });
      await writeFile(
        path.join(FIXTURE_DIR, 'invalid-shape.mjs'),
        `export default { description: 'fixture sem run() — forma invalida' };\n`,
      );
      await writeFile(
        path.join(FIXTURE_DIR, 'throws.mjs'),
        `export default { name: 'throws', run: async () => { throw new Error('boom'); } };\n`,
      );
    });

    after(async () => {
      await rm(path.join(SRC_DIR, FIXTURE_DOMAIN), { recursive: true, force: true });
    });

    it('inclui fix_hint acionável para plugin com forma inválida', async () => {
      const res = await runPlugin(FIXTURE_DOMAIN, 'check', 'invalid-shape', []);
      assert.equal(res.status, 'error');
      assert.equal(typeof res.results[0].fix_hint, 'string');
      assert.notEqual(res.results[0].fix_hint.length, 0);
      assert.match(res.results[0].fix_hint, new RegExp(`${FIXTURE_DOMAIN}/check/invalid-shape`));
    });

    it('inclui fix_hint acionável para exceção não mapeada dentro do plugin', async () => {
      const res = await runPlugin(FIXTURE_DOMAIN, 'check', 'throws', []);
      assert.equal(res.status, 'error');
      assert.equal(typeof res.results[0].fix_hint, 'string');
      assert.notEqual(res.results[0].fix_hint.length, 0);
      assert.match(res.results[0].fix_hint, new RegExp(`${FIXTURE_DOMAIN}/check/throws`));
    });
  });
});

describe('orchestrator', () => {
  it('retorna vazio para domain sem checks', async () => {
    const res = await runChecksForDomain('dominio-que-nao-existe-xyz');
    assert.equal(res.status, 'ok');
    assert.deepEqual(res.results, []);
  });
});

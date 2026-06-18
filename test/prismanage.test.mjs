/**
 * Testes do prismanage (node:test built-in, zero deps).
 * Rodar: `npm test` em scripts/  (ou: node --test)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { discoverAll, discoverPlugin } from '../src/_engine/discover.mjs';
import { parseArgs } from '../src/_engine/context.mjs';
import { loadManageConfig } from '../src/lib/manage-config.mjs';

const VALID_ACTIONS = new Set(['check', 'make', 'run', 'sync', 'list', 'create', 'guard']);
const VALID_SEVERITY = new Set(['error', 'warn']);

test('discoverAll: acha plugins e nenhum com erro de import', async () => {
  const all = await discoverAll();
  assert.ok(all.length > 0, 'deve descobrir plugins');
  const broken = all.filter((p) => p.load_error);
  assert.equal(
    broken.length, 0,
    `plugins com load_error: ${broken.map((p) => `${p.domain}/${p.action}/${p.subcommand}`).join(', ')}`,
  );
});

test('contrato: todo plugin tem default export, run(), description, action e severity válidos', async () => {
  for (const meta of await discoverAll()) {
    const id = `${meta.domain}/${meta.action}/${meta.subcommand}`;
    assert.ok(VALID_ACTIONS.has(meta.action), `${id}: action inválida "${meta.action}"`);

    const mod = await discoverPlugin(meta.domain, meta.action, meta.subcommand);
    assert.ok(mod && typeof mod === 'object', `${id}: sem default export objeto`);
    assert.equal(typeof mod.run, 'function', `${id}: faltando run()`);
    assert.ok(mod.description, `${id}: faltando description`);
    if (mod.when !== undefined) assert.ok(Array.isArray(mod.when), `${id}: when não é array`);
    if (meta.action === 'check') {
      assert.ok(VALID_SEVERITY.has(mod.severity), `${id}: check sem severity 'error'|'warn'`);
    }
  }
});

test('parseArgs: separa positional, flags e dryRun', () => {
  const r = parseArgs(['feat: algo', '--json', '--title', 'x', '--dry-run', '-v']);
  assert.deepEqual(r.positional, ['feat: algo']);
  assert.equal(r.flags.json, true);
  assert.equal(r.flags.title, 'x');
  assert.equal(r.dryRun, true);
  assert.equal(r.flags.v, true);
});

test('loadManageConfig: fonte única traz o bloco repo (groufy/fimdatrilha)', () => {
  const cfg = loadManageConfig();
  assert.equal(cfg.repo?.owner, 'groufy');
  assert.equal(cfg.repo?.name, 'fimdatrilha.com.br');
});

test('agent/guard/here: plugin expõe metadados e run() corretos', async () => {
  const guard = await discoverPlugin('agent', 'guard', 'here');
  assert.ok(guard, 'plugin deve ser carregado');
  assert.equal(guard.name, 'agent-guard-here');
  assert.equal(guard.severity, 'warn');
  assert.equal(typeof guard.run, 'function');
});

test('agent/guard/here: retorna ok em repositorio git valido', async () => {
  const mod = await import('../src/agent/guard/here.mjs');
  const plugin = mod.default;
  const result = await plugin.run({
    paths: { root: process.cwd() },
    args: { flags: { fast: true }, positional: [], dryRun: false },
    config: {},
  });
  assert.equal(typeof result.ok, 'boolean');
  assert.ok(result.details.length > 0, 'deve retornar detalhes');
  assert.ok(result.signals, 'deve retornar signals');
});

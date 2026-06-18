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

test('github/check/context: plugin expõe metadados e run() corretos', async () => {
  const ctx = await discoverPlugin('github', 'check', 'context');
  assert.ok(ctx, 'plugin deve ser carregado');
  assert.equal(ctx.name, 'github-check-context');
  assert.equal(ctx.severity, 'warn');
  assert.equal(ctx.supports_dry_run, false);
  assert.equal(typeof ctx.run, 'function');
});

test('github/check/context: formatMilestone destaca ativo e formata progresso', async () => {
  const { formatMilestone } = await import('../src/github/check/context.mjs');

  const open = {
    number: 9,
    title: 'Admin Panel',
    state: 'open',
    open_issues: 8,
    closed_issues: 2,
    due_on: null,
  };
  assert.equal(
    formatMilestone(open, true),
    '→ #9 "Admin Panel" (open) — 2/10 (20%)',
  );
  assert.equal(
    formatMilestone(open, false),
    '  #9 "Admin Panel" (open) — 2/10 (20%)',
  );

  const closed = {
    number: 6,
    title: 'Contexto de Agente',
    state: 'closed',
    open_issues: 0,
    closed_issues: 15,
    due_on: '2026-06-17T23:59:59Z',
  };
  assert.equal(
    formatMilestone(closed, false),
    '  #6 "Contexto de Agente" [closed] — 15/15 (100%) — vence em 2026-06-17',
  );

  const empty = {
    number: 1,
    title: 'Empty',
    state: 'open',
    open_issues: 0,
    closed_issues: 0,
    due_on: null,
  };
  assert.equal(
    formatMilestone(empty, false),
    '  #1 "Empty" (open) — sem issues',
  );
});


import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolveFeatureDir } from '../src/lib/specs.mjs';

test('lib/specs: resolveFeatureDir encontra feature pela branch declarada', () => {
  const root = join(tmpdir(), `prismanage-spec-test-${Date.now()}`);
  const specsRoot = join(root, 'docs', 'especificacoes');
  const featureDir = join(specsRoot, 'payments-production');
  mkdirSync(featureDir, { recursive: true });

  writeFileSync(join(featureDir, 'prd.md'), '# PRD\n', 'utf8');
  writeFileSync(
    join(featureDir, 'status.md'),
    '---\nfeature: payments-production\nstatus: in-progress\nbranch: feat/issue-353/dedup-webhook-kv\n---\n',
    'utf8',
  );

  try {
    const ctx = { paths: { root }, config: {} };
    assert.equal(
      resolveFeatureDir(ctx, { branch: 'feat/issue-353/dedup-webhook-kv' }),
      featureDir,
    );
    assert.equal(resolveFeatureDir(ctx, { branch: 'outra-branch' }), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('github/sync/pr: plugin expõe metadados e run() corretos', async () => {
  const pr = await discoverPlugin('github', 'sync', 'pr');
  assert.ok(pr, 'plugin deve ser carregado');
  assert.equal(pr.name, 'github-sync-pr');
  assert.equal(pr.supports_dry_run, true);
  assert.equal(typeof pr.run, 'function');
});

test('github/sync/subtasks: plugin expõe metadados e run() corretos', async () => {
  const subtasks = await discoverPlugin('github', 'sync', 'subtasks');
  assert.ok(subtasks, 'plugin deve ser carregado');
  assert.equal(subtasks.name, 'github-sync-subtasks');
  assert.equal(subtasks.supports_dry_run, true);
  assert.equal(typeof subtasks.run, 'function');
});


test('lib/specs: resolveFeatureDir encontra feature pelo nome', () => {
  const root = join(tmpdir(), `prismanage-spec-name-${Date.now()}`);
  const specsRoot = join(root, 'docs', 'especificacoes');
  const featureDir = join(specsRoot, 'admin-dashboard');
  mkdirSync(featureDir, { recursive: true });

  writeFileSync(join(featureDir, 'prd.md'), '# PRD\n', 'utf8');
  writeFileSync(
    join(featureDir, 'status.md'),
    '---\nfeature: admin-dashboard\nstatus: not-started\n---\n',
    'utf8',
  );

  try {
    const ctx = { paths: { root }, config: {} };
    assert.equal(resolveFeatureDir(ctx, { featureName: 'admin-dashboard' }), featureDir);
    assert.equal(resolveFeatureDir(ctx, { featureName: 'nao-existe' }), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('github/make/issues-from-spec: plugin expõe metadados e run() corretos', async () => {
  const plugin = await discoverPlugin('github', 'make', 'issues-from-spec');
  assert.ok(plugin, 'plugin deve ser carregado');
  assert.equal(plugin.name, 'github-make-issues-from-spec');
  assert.equal(plugin.supports_dry_run, true);
  assert.equal(typeof plugin.run, 'function');
});

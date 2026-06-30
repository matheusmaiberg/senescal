/**
 * Testes do sistema de specs (config-driven + scaffolder).
 * Rodar: `npm test` em scripts/  (ou: node --test)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { specsConfig, findFeatureDirs, SPECS_DEFAULTS } from '../src/lib/specs.mjs';
import { loadManageConfig } from '../src/lib/manage-config.mjs';
import makeSpec from '../src/docs/make/spec.mjs';
import checkConventions from '../src/docs/check/conventions.mjs';

const SCRIPTS_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');

const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function makeCtx({ root, docs, flags = {}, positional = [], config = {} }) {
  return {
    log: noopLog,
    paths: { root, docs, scripts: SCRIPTS_DIR },
    config,
    args: { positional, flags, dryRun: flags['dry-run'] === true },
  };
}

function tmpDir(prefix) {
  return fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix));
}

function writeFile(p, content) {
  fsSync.mkdirSync(nodePath.dirname(p), { recursive: true });
  fsSync.writeFileSync(p, content, 'utf8');
}

// ─── config ───────────────────────────────────────────────────────────────────

test('manage.config.json traz o bloco specs (fonte única)', () => {
  const cfg = loadManageConfig();
  assert.equal(cfg.specs?.root, 'docs/especificacoes');
  assert.ok(cfg.specs?.required_files?.includes('status.md'));
  assert.ok(cfg.specs?.optional_files?.includes('runbook.md'));
});

test('specsConfig: defaults sem config + merge raso com override', () => {
  assert.deepEqual(specsConfig({}), SPECS_DEFAULTS);
  assert.deepEqual(specsConfig(undefined), SPECS_DEFAULTS);

  const merged = specsConfig({ config: { specs: { root: 'meus/docs', stale_days: 10 } } });
  assert.equal(merged.root, 'meus/docs');
  assert.equal(merged.stale_days, 10);
  // chaves não sobrescritas mantêm o default
  assert.deepEqual(merged.required_files, SPECS_DEFAULTS.required_files);
});

test('findFeatureDirs: acha pastas com a âncora, pula skip_dirs e ocultas', () => {
  const root = tmpDir('specs-find-');
  try {
    writeFile(nodePath.join(root, 'alpha', 'prd.md'), '# a');
    writeFile(nodePath.join(root, 'beta', 'prd.md'), '# b');
    writeFile(nodePath.join(root, 'grupo', 'nested', 'prd.md'), '# n');
    writeFile(nodePath.join(root, '_template', 'prd.md'), '# t');
    writeFile(nodePath.join(root, '.oculto', 'prd.md'), '# o');
    writeFile(nodePath.join(root, 'semancora', 'status.md'), '# s');

    const dirs = findFeatureDirs(root, 'prd.md', ['_template']).map((d) => nodePath.basename(d)).sort();
    assert.deepEqual(dirs, ['alpha', 'beta', 'nested']);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── scaffolder (docs make spec) ────────────────────────────────────────────────

test('make spec: cria o núcleo de 6 arquivos (sem runbook) e substitui tokens', async () => {
  const root = tmpDir('specs-make-');
  try {
    const ctx = makeCtx({ root, docs: nodePath.join(root, 'docs'), positional: ['minha-feature'], flags: { owner: 'dono x', prefix: 'MF' } });
    const r = await makeSpec.run(ctx);
    assert.equal(r.ok, true);
    assert.equal(r.result, 'created');

    const outDir = nodePath.join(root, 'docs', 'especificacoes', 'minha-feature');
    const files = fsSync.readdirSync(outDir).sort();
    assert.deepEqual(files, ['context.md', 'decisions.md', 'ears.md', 'prd.md', 'status.md', 'tasks.md']);

    const status = fsSync.readFileSync(nodePath.join(outDir, 'status.md'), 'utf8');
    assert.match(status, /feature: "minha-feature"/);
    assert.match(status, /status: not-started/);            // panel-válido na criação
    assert.match(status, /owner: "dono x"/);
    assert.match(status, /aliases: \["minha-feature-status"\]/);
    assert.doesNotMatch(status, /\{[a-z]+\}/);              // sem tokens não-substituídos

    const prd = fsSync.readFileSync(nodePath.join(outDir, 'prd.md'), 'utf8');
    assert.match(prd, /title: "Minha Feature — PRD"/);       // slugToTitle no default
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('make spec: --with-runbook cria 7 arquivos', async () => {
  const root = tmpDir('specs-runbook-');
  try {
    const ctx = makeCtx({ root, docs: nodePath.join(root, 'docs'), positional: ['feat-x'], flags: { 'with-runbook': true } });
    const r = await makeSpec.run(ctx);
    assert.equal(r.ok, true);
    const outDir = nodePath.join(root, 'docs', 'especificacoes', 'feat-x');
    assert.equal(fsSync.readdirSync(outDir).length, 7);
    assert.ok(fsSync.existsSync(nodePath.join(outDir, 'runbook.md')));
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('make spec: idempotente — re-rodar pula existentes (sem --overwrite)', async () => {
  const root = tmpDir('specs-idem-');
  try {
    const docs = nodePath.join(root, 'docs');
    const ctx1 = makeCtx({ root, docs, positional: ['idem'] });
    await makeSpec.run(ctx1);
    const prdPath = nodePath.join(docs, 'especificacoes', 'idem', 'prd.md');
    fsSync.writeFileSync(prdPath, '# PREENCHIDO PELO HUMANO', 'utf8'); // simula preenchimento

    const ctx2 = makeCtx({ root, docs, positional: ['idem'] });
    const r = await makeSpec.run(ctx2);
    assert.equal(r.result, 'exists');
    assert.equal(fsSync.readFileSync(prdPath, 'utf8'), '# PREENCHIDO PELO HUMANO'); // não clobberou
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('make spec: --dry-run não escreve nada', async () => {
  const root = tmpDir('specs-dry-');
  try {
    const docs = nodePath.join(root, 'docs');
    const ctx = makeCtx({ root, docs, positional: ['nada'], flags: { 'dry-run': true } });
    const r = await makeSpec.run(ctx);
    assert.equal(r.result, 'dry-run');
    assert.equal(fsSync.existsSync(nodePath.join(docs, 'especificacoes', 'nada')), false);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('make spec: rejeita feature não-kebab e exige argumento', async () => {
  const root = tmpDir('specs-bad-');
  try {
    const bad = await makeSpec.run(makeCtx({ root, docs: root, positional: ['Bad_Name'] }));
    assert.equal(bad.ok, false);
    assert.match(bad.message, /kebab-case/);

    const empty = await makeSpec.run(makeCtx({ root, docs: root, positional: [] }));
    assert.equal(empty.ok, false);
    assert.match(empty.message, /obrigatório/);
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('make spec: valores com `$` não corrompem o frontmatter (replacement literal)', async () => {
  const root = tmpDir('specs-dollar-');
  try {
    const docs = nodePath.join(root, 'docs');
    const ctx = makeCtx({ root, docs, positional: ['cifrao'], flags: { owner: 'a$&b $` c $1' } });
    const r = await makeSpec.run(ctx);
    assert.equal(r.ok, true);
    const status = fsSync.readFileSync(nodePath.join(docs, 'especificacoes', 'cifrao', 'status.md'), 'utf8');
    assert.match(status, /owner: "a\$&b \$` c \$1"/); // valor literal, sem expansão de $&/$1
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

test('make spec: flag booleano ANTES do positional não engole a feature', async () => {
  const root = tmpDir('specs-swallow-');
  try {
    const docs = nodePath.join(root, 'docs');
    // simula `docs make spec --with-runbook feat-z` (parser engole o positional)
    const ctx = makeCtx({ root, docs, positional: [], flags: { 'with-runbook': 'feat-z' } });
    const r = await makeSpec.run(ctx);
    assert.equal(r.ok, true);
    const outDir = nodePath.join(docs, 'especificacoes', 'feat-z');
    assert.equal(fsSync.existsSync(outDir), true);             // feature recuperada
    assert.equal(fsSync.readdirSync(outDir).length, 7);        // --with-runbook honrado
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

// ─── conventions config-driven ──────────────────────────────────────────────────

test('check conventions: flagga núcleo incompleto, runbook ausente NÃO conta', async () => {
  const root = tmpDir('specs-conv-');
  try {
    const base = nodePath.join(root, 'docs', 'especificacoes');
    // feature completa (6 required_files + frontmatter cheio no status.md), sem runbook
    for (const f of SPECS_DEFAULTS.required_files) {
      const fm = f === 'status.md'
        ? '---\nfeature: completa\ntype: status\nstatus: in-progress\nupdated: 2026-06-16\n---\nok'
        : `# ${f}`;
      writeFile(nodePath.join(base, 'completa', f), fm);
    }
    // feature incompleta: só prd.md (faltam os outros 5, incl. status.md)
    writeFile(nodePath.join(base, 'incompleta', 'prd.md'), '# prd');

    const ctx = makeCtx({ root, docs: nodePath.join(root, 'docs'), config: { specs: SPECS_DEFAULTS } });
    const r = await checkConventions.run(ctx);

    assert.equal(r.ok, false);
    const blob = r.details.join('\n');
    assert.match(blob, /especificacoes\/incompleta\/: faltam/);
    assert.doesNotMatch(blob, /especificacoes\/completa\/: faltam/);
    assert.doesNotMatch(blob, /runbook\.md/);   // opcional → nunca flaggado
  } finally {
    fsSync.rmSync(root, { recursive: true, force: true });
  }
});

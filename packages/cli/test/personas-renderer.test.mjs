/**
 * test/personas-renderer.test.mjs — orquestração load → resolve → grava.
 *
 * Usa os templates reais do repo (personas/_base/* + personas concretas)
 * pra validar o pipeline end-to-end.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { PACKAGE_ROOT } from '../src/_engine/root.mjs';
import { renderPersonas } from '../src/setup/lib/personas-renderer.mjs';
import { _clearCache } from '../src/lib/personas-loader.mjs';

const TEMPLATES_PERSONAS_DIR = nodePath.join(PACKAGE_ROOT, 'templates', 'claude', 'personas');

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

const SUBS = {
  REPO: 'acme/rocket',
  OWNER: 'acme',
  REPO_NAME: 'rocket',
  PRISMANAGE_VERSION: '9.9.9',
};

test.beforeEach(() => _clearCache());

test('renderPersonas: grava concretas em outputDir, NÃO grava bases', async () => {
  const outDir = tmpDir('renderer-output-');
  try {
    const result = await renderPersonas({
      personasDir: TEMPLATES_PERSONAS_DIR,
      outputDir: outDir,
      subs: SUBS,
    });
    assert.ok(result.created.includes('github-implementor'));
    assert.ok(result.created.includes('pr-reviewer'));
    assert.ok(result.created.includes('spec-planner'));
    assert.ok(result.created.includes('analista'));
    assert.ok(result.created.includes('test-author'));
    assert.ok(result.created.includes('prismanage-orchestrator'));
    assert.equal(result.errors.length, 0);

    // Bases NÃO são gravadas
    assert.ok(!fsSync.existsSync(nodePath.join(outDir, '_base')));
    assert.ok(!fsSync.existsSync(nodePath.join(outDir, '_base', 'implementor.md')));
  } finally { fsSync.rmSync(outDir, { recursive: true, force: true }); }
});

test('renderPersonas: output tem tokens substituídos (REPO, PRISMANAGE_VERSION)', async () => {
  const outDir = tmpDir('renderer-tokens-');
  try {
    await renderPersonas({
      personasDir: TEMPLATES_PERSONAS_DIR,
      outputDir: outDir,
      subs: SUBS,
    });
    const content = fsSync.readFileSync(
      nodePath.join(outDir, 'github-implementor.md'),
      'utf8',
    );
    assert.ok(!content.includes('{{REPO}}'), 'token {{REPO}} não deveria aparecer');
    assert.ok(!content.includes('{{PRISMANAGE_VERSION}}'), 'token {{PRISMANAGE_VERSION}} não deveria aparecer');
    assert.match(content, /acme\/rocket/);
    assert.match(content, /9\.9\.9/);
  } finally { fsSync.rmSync(outDir, { recursive: true, force: true }); }
});

test('renderPersonas: output tem corpo da base + corpo da concreta (extends resolvido)', async () => {
  const outDir = tmpDir('renderer-extends-');
  try {
    await renderPersonas({
      personasDir: TEMPLATES_PERSONAS_DIR,
      outputDir: outDir,
      subs: SUBS,
    });
    const content = fsSync.readFileSync(
      nodePath.join(outDir, 'github-implementor.md'),
      'utf8',
    );
    // Corpo da base (_base/implementor): "Princípios de engenharia"
    assert.match(content, /Princípios de engenharia/);
    // Corpo da concreta (github-implementor): "Checklist pré-commit"
    assert.match(content, /Checklist pré-commit/);
    // Ordem: base vem primeiro
    const baseIdx = content.indexOf('Princípios de engenharia');
    const concreteIdx = content.indexOf('Checklist pré-commit');
    assert.ok(baseIdx < concreteIdx, 'base deveria vir antes da concreta no corpo');
  } finally { fsSync.rmSync(outDir, { recursive: true, force: true }); }
});

test('renderPersonas: tools é union (base + concreta)', async () => {
  const outDir = tmpDir('renderer-tools-');
  try {
    await renderPersonas({
      personasDir: TEMPLATES_PERSONAS_DIR,
      outputDir: outDir,
      subs: SUBS,
    });
    const content = fsSync.readFileSync(
      nodePath.join(outDir, 'github-implementor.md'),
      'utf8',
    );
    // _base/implementor tem tools: ["Read", "Glob", "Grep"]
    // github-implementor tem tools: ["Write", "Edit", "Bash"]
    // Union: todos os 6 presentes
    for (const tool of ['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep']) {
      assert.ok(content.includes(`"${tool}"`), `esperava tool "${tool}" no output`);
    }
  } finally { fsSync.rmSync(outDir, { recursive: true, force: true }); }
});

test('renderPersonas: persona standalone (sem extends) funciona como antes', async () => {
  const outDir = tmpDir('renderer-standalone-');
  try {
    await renderPersonas({
      personasDir: TEMPLATES_PERSONAS_DIR,
      outputDir: outDir,
      subs: SUBS,
    });
    const content = fsSync.readFileSync(
      nodePath.join(outDir, 'analista.md'),
      'utf8',
    );
    assert.match(content, /name: analista/);
    assert.match(content, /meta-melhoria pós-merge/);
  } finally { fsSync.rmSync(outDir, { recursive: true, force: true }); }
});

test('renderPersonas: dry-run não grava, lista o que faria', async () => {
  const outDir = tmpDir('renderer-dry-');
  try {
    const result = await renderPersonas({
      personasDir: TEMPLATES_PERSONAS_DIR,
      outputDir: outDir,
      subs: SUBS,
      dryRun: true,
    });
    assert.ok(result.created.length > 0);
    assert.ok(!fsSync.existsSync(nodePath.join(outDir, 'github-implementor.md')));
  } finally { fsSync.rmSync(outDir, { recursive: true, force: true }); }
});

test('renderPersonas: sobrescreve só com --overwrite', async () => {
  const outDir = tmpDir('renderer-overwrite-');
  try {
    await renderPersonas({
      personasDir: TEMPLATES_PERSONAS_DIR,
      outputDir: outDir,
      subs: SUBS,
    });
    // Segunda chamada sem overwrite: skipped
    const result = await renderPersonas({
      personasDir: TEMPLATES_PERSONAS_DIR,
      outputDir: outDir,
      subs: SUBS,
    });
    assert.ok(result.skipped.includes('github-implementor'));
    assert.equal(result.created.length, 0);

    // Com overwrite: re-grava
    const result2 = await renderPersonas({
      personasDir: TEMPLATES_PERSONAS_DIR,
      outputDir: outDir,
      subs: SUBS,
      overwrite: true,
    });
    assert.ok(result2.created.some(c => c.includes('github-implementor')));
  } finally { fsSync.rmSync(outDir, { recursive: true, force: true }); }
});

test('renderPersonas: personasDir inexistente → vazio sem erro', async () => {
  const outDir = tmpDir('renderer-nodir-');
  try {
    const result = await renderPersonas({
      personasDir: '/nonexistent/path',
      outputDir: outDir,
      subs: SUBS,
    });
    assert.equal(result.created.length, 0);
    assert.equal(result.errors.length, 0);
  } finally { fsSync.rmSync(outDir, { recursive: true, force: true }); }
});

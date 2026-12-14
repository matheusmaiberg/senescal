/**
 * test/release-agents-sync.test.mjs — release/lib/agents-sync.mjs (#290 fix cycle 1)
 *
 * O gate dogfood compara os agents instalados (.claude/agents/*.md) contra a
 * FONTE instalada de verdade: templates/claude/personas/*.md (topo) do pacote
 * sendo releasado (dir/templates/claude/personas) — é de lá que
 * renderPersonas grava .claude/agents/<nome>.md (setup/run/claude.mjs +
 * personas-renderer.mjs), carimbando versão#revisão. O antigo espelho
 * congelado foi removido na F5 (#359) e NÃO é a fonte.
 *
 * Hermético: fixture mkdtempSync por caso (padrão de setup-run-claude.test.mjs).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import {
  checkInstalledAgentsSync,
  isDogfoodCliRelease,
} from '../src/release/lib/agents-sync.mjs';

const PKG_NAME = '@matheusmaiberg/senescal';
const PKG_VERSION = '0.9.0';

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}

function personaContent({ version = '{{SENESCAL_VERSION}}', revision = 1, legacyKey = false } = {}) {
  const key = legacyKey ? 'prismanage_version' : 'senescal_version';
  const lines = ['---', 'name: fixture'];
  if (version !== null) lines.push(`${key}: ${version}`);
  if (revision !== null) lines.push(`agent_revision: ${revision}`);
  lines.push('---', '');
  return lines.join('\n');
}

/**
 * Monta root/ + root/packages/cli (dir do pacote) com templates em
 * dir/templates/claude/personas/ e instalados em root/.claude/agents/.
 * personas/installed: { '<nome>.md': personaContentOpts }
 */
function makeFixture({ pkgName = PKG_NAME, pkgVersion = PKG_VERSION, personas = {}, installed = {}, withPackageJson = true } = {}) {
  const base = tmpDir('agents-sync-');
  const root = nodePath.join(base, 'repo');
  const dir = nodePath.join(root, 'packages', 'cli');
  const personasDir = nodePath.join(dir, 'templates', 'claude', 'personas');
  const installedDir = nodePath.join(root, '.claude', 'agents');
  fsSync.mkdirSync(personasDir, { recursive: true });
  fsSync.mkdirSync(installedDir, { recursive: true });

  if (withPackageJson) {
    fsSync.writeFileSync(
      nodePath.join(dir, 'package.json'),
      JSON.stringify({ name: pkgName, version: pkgVersion }),
      'utf8',
    );
  }
  for (const [file, opts] of Object.entries(personas)) {
    fsSync.writeFileSync(nodePath.join(personasDir, file), personaContent(opts), 'utf8');
  }
  for (const [file, opts] of Object.entries(installed)) {
    fsSync.writeFileSync(nodePath.join(installedDir, file), personaContent(opts), 'utf8');
  }
  return { base, root, dir, personasDir, installedDir };
}

const syncedPair = {
  personas: { 'pr-reviewer.md': { revision: 2 } },
  installed: { 'pr-reviewer.md': { version: PKG_VERSION, revision: 2 } },
};

test('sincronizado → [] (e _base/ não é enumerado)', () => {
  const f = makeFixture(syncedPair);
  // _base/ é herança de personas, não vira agent instalado — fora da enumeração.
  const baseDir = nodePath.join(f.personasDir, '_base');
  fsSync.mkdirSync(baseDir, { recursive: true });
  fsSync.writeFileSync(nodePath.join(baseDir, 'reviewer.md'), personaContent({ revision: 9 }), 'utf8');

  assert.deepEqual(checkInstalledAgentsSync(f.root, { dir: f.dir }), []);
});

test('drift de versão → problem citando o agent', () => {
  const f = makeFixture({
    personas: { 'pr-reviewer.md': { revision: 2 } },
    installed: { 'pr-reviewer.md': { version: '0.0.1', revision: 1, legacyKey: true } },
  });

  const problems = checkInstalledAgentsSync(f.root, { dir: f.dir });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /agent \.claude\/agents\/pr-reviewer\.md desatualizado vs template/);
  assert.match(problems[0], /0\.0\.1#1 → 0\.9\.0#2/);
  assert.match(problems[0], /senescal setup run claude/);
});

test('drift só de revisão (mesma versão, agent_revision maior no template) → problem', () => {
  const f = makeFixture({
    personas: { 'pr-reviewer.md': { revision: 2 } },
    installed: { 'pr-reviewer.md': { version: PKG_VERSION, revision: 1 } },
  });

  const problems = checkInstalledAgentsSync(f.root, { dir: f.dir });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /pr-reviewer\.md/);
  assert.match(problems[0], /0\.9\.0#1 → 0\.9\.0#2/);
});

test('instalado ausente → problem', () => {
  const f = makeFixture({ personas: { 'pr-reviewer.md': { revision: 2 } }, installed: {} });

  const problems = checkInstalledAgentsSync(f.root, { dir: f.dir });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /agent \.claude\/agents\/pr-reviewer\.md ausente/);
});

test('template sem versão legível (tplV=null) → compara só a versão', () => {
  const f = makeFixture({
    personas: { 'pr-reviewer.md': { version: null, revision: 7 } },
    installed: { 'pr-reviewer.md': { version: PKG_VERSION, revision: 1 } },
  });

  assert.deepEqual(checkInstalledAgentsSync(f.root, { dir: f.dir }), []);
});

test('templates ilegíveis/inexistentes → problem fail-closed, sem vazar path absoluto nem hint errado', () => {
  const f = makeFixture({ personas: {}, installed: {} });
  fsSync.rmSync(nodePath.join(f.dir, 'templates'), { recursive: true, force: true });

  const problems = checkInstalledAgentsSync(f.root, { dir: f.dir });
  assert.equal(problems.length, 1);
  assert.doesNotMatch(problems[0], new RegExp(f.base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(problems[0], /setup run claude/);
  assert.match(problems[0], /pacote.*incompleto|reinstale/i);
});

test('manifesto de dir ilegível → [] (fail-open, sem duplicar a seção 4)', () => {
  const f = makeFixture({ ...syncedPair, withPackageJson: false });
  assert.deepEqual(checkInstalledAgentsSync(f.root, { dir: f.dir }), []);
});

test('isDogfoodCliRelease: false p/ nome de pacote diferente, slug≠npm e dir fora do root', () => {
  const other = makeFixture({ pkgName: 'outro-pacote' });
  assert.equal(isDogfoodCliRelease({ root: other.root, dir: other.dir, target: { slug: 'npm' } }), false);

  const f = makeFixture(syncedPair);
  assert.equal(isDogfoodCliRelease({ root: f.root, dir: f.dir, target: { slug: 'vite' } }), false);

  const outside = makeFixture(syncedPair);
  assert.equal(
    isDogfoodCliRelease({ root: f.root, dir: outside.dir, target: { slug: 'npm' } }),
    false,
  );
});

test('isDogfoodCliRelease: true no caso dogfood', () => {
  const f = makeFixture(syncedPair);
  assert.equal(isDogfoodCliRelease({ root: f.root, dir: f.dir, target: { slug: 'npm' } }), true);
});

test('isDogfoodCliRelease: entradas não-string → false, sem lançar', () => {
  assert.equal(isDogfoodCliRelease({ root: 42, dir: null, target: { slug: 'npm' } }), false);
  assert.equal(isDogfoodCliRelease({ root: undefined, dir: {}, target: { slug: 'npm' } }), false);
  assert.equal(isDogfoodCliRelease(), false);
  assert.equal(isDogfoodCliRelease({}), false);
});

test('isDogfoodCliRelease: path com case divergente no win32 ainda reconhece dogfood', { skip: process.platform !== 'win32' }, () => {
  const f = makeFixture(syncedPair);
  const upperRoot = f.root.toUpperCase();
  assert.equal(isDogfoodCliRelease({ root: upperRoot, dir: f.dir, target: { slug: 'npm' } }), true);
});

test('checkInstalledAgentsSync: entradas não-string → [], sem lançar', () => {
  assert.deepEqual(checkInstalledAgentsSync(null), []);
  assert.deepEqual(checkInstalledAgentsSync(42, { dir: 42 }), []);
  assert.deepEqual(checkInstalledAgentsSync(undefined, {}), []);
});

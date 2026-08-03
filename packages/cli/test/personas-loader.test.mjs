/**
 * test/personas-loader.test.mjs — leitura de personas do disco.
 *
 * Hermético: cria tmpdir com fixtures de personas e valida load/list/validações.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import {
  loadPersona,
  listPersonas,
  listConcretePersonas,
  loadAllPersonas,
  _clearCache,
} from '../src/lib/personas-loader.mjs';

function tmpDir(prefix) {
  return fsSync.realpathSync(fsSync.mkdtempSync(nodePath.join(os.tmpdir(), prefix)));
}
function writePersona(dir, name, content) {
  const full = nodePath.join(dir, `${name}.md`);
  fsSync.mkdirSync(nodePath.dirname(full), { recursive: true });
  fsSync.writeFileSync(full, content, 'utf8');
}
function fixtureDir() {
  const dir = tmpDir('personas-loader-');
  // base
  writePersona(dir, '_base/implementor', [
    '---',
    'name: _base/implementor',
    'description: Base para implementadores',
    'tools: ["Read", "Glob"]',
    '---',
    '',
    '# Base do implementador',
    '',
    'Conteúdo compartilhado.',
  ].join('\n'));
  // concreta com extends
  writePersona(dir, 'github-implementor', [
    '---',
    'name: github-implementor',
    'extends: _base/implementor',
    'description: Implementador concreto',
    'color: purple',
    'tools: ["Write", "Edit", "Bash"]',
    '---',
    '',
    '# Específico',
    '',
    'Conteúdo próprio.',
  ].join('\n'));
  // concreta standalone
  writePersona(dir, 'analista', [
    '---',
    'name: analista',
    'description: Meta-analista',
    'tools: ["Read", "Grep"]',
    '---',
    '',
    'Corpo do analista.',
  ].join('\n'));
  return dir;
}

test.beforeEach(() => _clearCache());

test('listPersonas: retorna todas (bases + concretas)', async () => {
  const dir = fixtureDir();
  try {
    const all = await listPersonas(dir);
    assert.deepStrictEqual(all.sort(), ['_base/implementor', 'analista', 'github-implementor']);
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('listConcretePersonas: exclui _base/', async () => {
  const dir = fixtureDir();
  try {
    const concrete = await listConcretePersonas(dir);
    assert.deepStrictEqual(concrete.sort(), ['analista', 'github-implementor']);
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('loadPersona: persona concreta sem extends (compat retro)', async () => {
  const dir = fixtureDir();
  try {
    const p = await loadPersona('analista', dir);
    assert.equal(p.meta.name, 'analista');
    assert.equal(p.meta.description, 'Meta-analista');
    assert.deepStrictEqual(p.meta.tools, ['Read', 'Grep']);
    assert.match(p.body, /Corpo do analista/);
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('loadPersona: persona concreta com extends preserva o campo extends no meta', async () => {
  const dir = fixtureDir();
  try {
    const p = await loadPersona('github-implementor', dir);
    assert.equal(p.meta.extends, '_base/implementor');
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('loadPersona: base com extends → throw (profundidade máx 1)', async () => {
  const dir = tmpDir('personas-base-bad-');
  try {
    writePersona(dir, '_base/bad', '---\nname: _base/bad\nextends: _base/implementor\n---\n');
    await assert.rejects(
      () => loadPersona('_base/bad', dir),
      /não pode ter `extends`/,
    );
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('loadPersona: extends fora de _base/ → throw', async () => {
  const dir = tmpDir('personas-bad-extends-');
  try {
    writePersona(dir, 'concrete', '---\nname: concrete\nextends: other\n---\n');
    await assert.rejects(
      () => loadPersona('concrete', dir),
      /deve começar com `_base\/`/,
    );
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('loadPersona: persona inexistente → throw', async () => {
  const dir = fixtureDir();
  try {
    await assert.rejects(
      () => loadPersona('desconhecido', dir),
      /não encontrada/,
    );
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('loadAllPersonas: carrega todas numa Map', async () => {
  const dir = fixtureDir();
  try {
    const all = await loadAllPersonas(dir);
    assert.equal(all.size, 3);
    assert.ok(all.has('_base/implementor'));
    assert.ok(all.has('github-implementor'));
    assert.ok(all.has('analista'));
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('cache: loadPersona cacheia — segunda chamada não relê o disco', async () => {
  const dir = fixtureDir();
  try {
    const p1 = await loadPersona('analista', dir);
    // Altera o arquivo no disco
    fsSync.writeFileSync(
      nodePath.join(dir, 'analista.md'),
      '---\nname: analista\ndescription: NOVA\n---\n',
      'utf8',
    );
    const p2 = await loadPersona('analista', dir);
    // Deve retornar o cacheado (description antiga)
    assert.equal(p2.meta.description, p1.meta.description);
    assert.notEqual(p2.meta.description, 'NOVA');
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

test('_clearCache: força recarregar', async () => {
  const dir = tmpDir('personas-clearcache-');
  try {
    writePersona(dir, 'x', '---\nname: x\nversion: 1\n---\n');
    const p1 = await loadPersona('x', dir);
    assert.equal(p1.meta.version, 1);
    fsSync.writeFileSync(
      nodePath.join(dir, 'x.md'),
      '---\nname: x\nversion: 2\n---\n',
      'utf8',
    );
    _clearCache();
    const p2 = await loadPersona('x', dir);
    assert.equal(p2.meta.version, 2);
  } finally { fsSync.rmSync(dir, { recursive: true, force: true }); }
});

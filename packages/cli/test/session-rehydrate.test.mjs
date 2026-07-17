/**
 * test/session-rehydrate.test.mjs — templates/claude/hooks/session-rehydrate.mjs
 *
 * Foco: as funções puras de detecção de recursos novos (#121). Zero IO de rede
 * (não chama prismanage/git); usa dirs temporários para scanResources/readSeen/writeSeen.
 * O bloco de IO do hook só roda como script (isMain), então importar é side-effect-free.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';

import {
  extractName,
  extractDesc,
  seenKey,
  diffNew,
  formatNewResources,
  scanResources,
  readSeen,
  writeSeen,
} from '../templates/claude/hooks/session-rehydrate.mjs';

// ─── helpers ─────────────────────────────────────────────────────────────────

function mkTempClaudeDir() {
  const root = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'sr-rehydrate-'));
  const claude = nodePath.join(root, '.claude');
  for (const d of ['agents', 'skills', 'commands', 'hooks']) {
    fs.mkdirSync(nodePath.join(claude, d), { recursive: true });
  }
  return { claude, root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function writeFile(dir, name, content) {
  fs.writeFileSync(nodePath.join(dir, name), content, 'utf8');
}

// ─── extractName ─────────────────────────────────────────────────────────────

test('extractName: lê name do frontmatter', () => {
  const { claude, cleanup } = mkTempClaudeDir();
  try {
    writeFile(nodePath.join(claude, 'agents'), 'a.md', '---\nname: meu-agente\ndescription: x\n---\nbody');
    assert.equal(extractName(nodePath.join(claude, 'agents', 'a.md'), 'fallback'), 'meu-agente');
  } finally { cleanup(); }
});

test('extractName: sem frontmatter -> fallback (stem)', () => {
  const { claude, cleanup } = mkTempClaudeDir();
  try {
    writeFile(nodePath.join(claude, 'commands'), 'c.md', 'Sem frontmatter aqui.');
    assert.equal(extractName(nodePath.join(claude, 'commands', 'c.md'), 'c'), 'c');
  } finally { cleanup(); }
});

// ─── extractDesc ─────────────────────────────────────────────────────────────

test('extractDesc: inline', () => {
  const { claude, cleanup } = mkTempClaudeDir();
  try {
    writeFile(nodePath.join(claude, 'agents'), 'a.md', '---\nname: a\ndescription: desc curta\n---\n');
    assert.equal(extractDesc(nodePath.join(claude, 'agents', 'a.md')), 'desc curta');
  } finally { cleanup(); }
});

test('extractDesc: block scalar (|) usa a primeira linha indentada', () => {
  const { claude, cleanup } = mkTempClaudeDir();
  try {
    writeFile(
      nodePath.join(claude, 'agents'),
      'a.md',
      '---\nname: a\ndescription: |\n  Primeira linha do bloco.\n  Segunda linha.\n---\n',
    );
    assert.equal(extractDesc(nodePath.join(claude, 'agents', 'a.md')), 'Primeira linha do bloco.');
  } finally { cleanup(); }
});

test('extractDesc: trunca com "…" quando > maxLen', () => {
  const { claude, cleanup } = mkTempClaudeDir();
  try {
    const long = 'x'.repeat(120);
    writeFile(nodePath.join(claude, 'agents'), 'a.md', '---\nname: a\ndescription: ' + long + '\n---\n');
    const d = extractDesc(nodePath.join(claude, 'agents', 'a.md'), 10);
    assert.equal(d.length, 10);
    assert.ok(d.endsWith('…'));
  } finally { cleanup(); }
});

test('extractDesc: sem description -> undefined', () => {
  const { claude, cleanup } = mkTempClaudeDir();
  try {
    writeFile(nodePath.join(claude, 'commands'), 'c.md', 'Sem description.');
    assert.equal(extractDesc(nodePath.join(claude, 'commands', 'c.md')), undefined);
  } finally { cleanup(); }
});

// ─── seenKey / diffNew / formatNewResources ──────────────────────────────────

test('seenKey: produz "type:id"', () => {
  assert.equal(seenKey({ type: 'agent', id: 'foo' }), 'agent:foo');
});

test('diffNew: filtra recursos já vistos', () => {
  const resources = [
    { type: 'agent', id: 'a' },
    { type: 'skill', id: 'b' },
    { type: 'hook', id: 'c' },
  ];
  assert.deepEqual(diffNew(resources, ['agent:a', 'hook:c']).map(seenKey), ['skill:b']);
});

test('diffNew: seen ausente/inválido devolve todos', () => {
  const resources = [{ type: 'agent', id: 'a' }];
  assert.equal(diffNew(resources, null).length, 1);
  assert.equal(diffNew(resources, 'not-an-array').length, 1);
});

test('formatNewResources: com e sem descrição', () => {
  assert.equal(
    formatNewResources([{ type: 'agent', id: 'a', desc: 'faz X' }]),
    'Novos recursos disponíveis: agent:a (faz X)',
  );
  assert.equal(
    formatNewResources([{ type: 'hook', id: 'c' }]),
    'Novos recursos disponíveis: hook:c',
  );
});

// ─── scanResources ───────────────────────────────────────────────────────────

test('scanResources: agents/skills por frontmatter, commands/hooks por stem', () => {
  const { claude, cleanup } = mkTempClaudeDir();
  try {
    writeFile(nodePath.join(claude, 'agents'), 'foo.md', '---\nname: foo-agent\ndescription: um agente\n---\n');
    writeFile(nodePath.join(claude, 'agents'), 'bar.md', 'Sem frontmatter.');
    writeFile(nodePath.join(claude, 'skills'), 'baz.md', '---\nname: baz-skill\ndescription: |\n  skill bloco\n---\n');
    writeFile(nodePath.join(claude, 'commands'), 'cmd.md', 'Comando sem frontmatter.');
    writeFile(nodePath.join(claude, 'hooks'), 'hook1.mjs', '// sem frontmatter\nexport default {};\n');
    writeFile(nodePath.join(claude, 'hooks'), 'hook2.mjs', 'export default {};\n');

    // Ordem do scan depende do filesystem (readdirSync); comparamos o conjunto ordenado.
    const got = scanResources(claude)
      .map((r) => ({ k: seenKey(r), desc: r.desc }))
      .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
    assert.deepEqual(got, [
      { k: 'agent:bar', desc: undefined },
      { k: 'agent:foo-agent', desc: 'um agente' },
      { k: 'command:cmd', desc: undefined },
      { k: 'hook:hook1', desc: undefined },
      { k: 'hook:hook2', desc: undefined },
      { k: 'skill:baz-skill', desc: 'skill bloco' },
    ]);
  } finally { cleanup(); }
});

test('scanResources: diretório ausente é ignorado (fail-open)', () => {
  const { claude, cleanup } = mkTempClaudeDir();
  try {
    fs.rmSync(nodePath.join(claude, 'skills'), { recursive: true, force: true });
    writeFile(nodePath.join(claude, 'agents'), 'a.md', '---\nname: a\n---\n');
    assert.deepEqual(scanResources(claude).map(seenKey), ['agent:a']);
  } finally { cleanup(); }
});

// ─── readSeen / writeSeen ────────────────────────────────────────────────────

test('readSeen/writeSeen: round-trip; ausente/inválido -> []', () => {
  const { claude, cleanup } = mkTempClaudeDir();
  try {
    const seenFile = nodePath.join(claude, '.agent-seen.json');
    assert.deepEqual(readSeen(seenFile), []); // ausente -> []
    writeSeen(seenFile, ['agent:a', 'skill:b']);
    assert.deepEqual(readSeen(seenFile), ['agent:a', 'skill:b']);
    writeFile(claude, '.agent-seen.json', '{ not valid json');
    assert.deepEqual(readSeen(seenFile), []); // inválido -> []
  } finally { cleanup(); }
});

// ─── composição do fluxo de detecção (1a vez vs steady-state) ────────────────

test('fluxo: 1a vez anuncia tudo e persiste; 2a vez não repete', () => {
  const { claude, cleanup } = mkTempClaudeDir();
  try {
    writeFile(nodePath.join(claude, 'agents'), 'foo.md', '---\nname: foo\ndescription: novo\n---\n');
    const seenFile = nodePath.join(claude, '.agent-seen.json');
    const resources = scanResources(claude);

    // 1a vez: arquivo ausente -> anuncia todos os recursos.
    const firstSeen = readSeen(seenFile);
    const firstTime = !fs.existsSync(seenFile);
    const toAnnounce1 = firstTime ? resources : diffNew(resources, firstSeen);
    assert.equal(toAnnounce1.length, 1);
    assert.equal(formatNewResources(toAnnounce1), 'Novos recursos disponíveis: agent:foo (novo)');
    writeSeen(seenFile, [...new Set([...firstSeen, ...toAnnounce1.map(seenKey)])].sort());

    // 2a vez: o recurso já está no seen -> nada a anunciar.
    const toAnnounce2 = diffNew(resources, readSeen(seenFile));
    assert.equal(toAnnounce2.length, 0);
  } finally { cleanup(); }
});

/**
 * test/hooks-overrides-docs.test.mjs — exemplo de hooks-overrides (#426)
 *
 * Trava a classe "exemplo que ensina chave morta": o
 * `hooks-overrides.example.json` (template + cópia provisionada) precisa
 * parsear como JSON válido (JSON não aceita comentários — `JSON.parse`
 * reprova), citar apenas rules existentes no `config.json` template, e a
 * cópia em `.claude/hooks/` precisa ficar byte-idêntica ao template.
 *
 * Nota: o teste só trava existência das rule keys no config base. Que um
 * campo específico (ex.: `branches`, `priority`) é consumido pela rule/
 * runner é semântica do loader/rules — documentada em
 * docs/arquitetura/sistemas/hooks.md §9.5.1, fora do alcance deste teste.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
// test/ -> packages/cli/ -> packages/ -> raiz do repo
const REPO_ROOT = path.join(TEST_DIR, '..', '..', '..');
const TEMPLATE_EXAMPLE = path.join(
  REPO_ROOT, 'packages', 'cli', 'templates', 'claude', 'hooks', 'hooks-overrides.example.json',
);
const LIVE_EXAMPLE = path.join(REPO_ROOT, '.claude', 'hooks', 'hooks-overrides.example.json');
const TEMPLATE_CONFIG = path.join(
  REPO_ROOT, 'packages', 'cli', 'templates', 'claude', 'hooks', 'config.json',
);

function readRaw(p, label) {
  assert.ok(fs.existsSync(p), `${label} não encontrado: ${p}`);
  return fs.readFileSync(p, 'utf8');
}

test('hooks-overrides.example.json (template) parseia como JSON válido', () => {
  const raw = readRaw(TEMPLATE_EXAMPLE, 'template do exemplo');
  const parsed = JSON.parse(raw);
  assert.equal(typeof parsed, 'object');
  assert.ok(parsed !== null && !Array.isArray(parsed), 'exemplo deve ser um objeto');
  assert.equal(typeof parsed.rules, 'object', 'exemplo deve declarar `rules`');
  assert.ok(parsed.rules !== null && !Array.isArray(parsed.rules), '`rules` deve ser um objeto');
  assert.ok(Object.keys(parsed.rules).length > 0, '`rules` não pode ser vazio');
});

test('hooks-overrides.example.json: toda rule citada existe no config.json template', () => {
  const example = JSON.parse(readRaw(TEMPLATE_EXAMPLE, 'template do exemplo'));
  const config = JSON.parse(readRaw(TEMPLATE_CONFIG, 'config template'));
  const knownRules = new Set(Object.keys(config.rules ?? {}));
  assert.ok(knownRules.size > 0, 'config template sem rules (sanity)');

  for (const name of Object.keys(example.rules ?? {})) {
    assert.ok(
      knownRules.has(name),
      `rule '${name}' citada no exemplo não existe no config.json template — ` +
      'exemplo ensinando chave morta (issue #426)',
    );
  }
});

test('hooks-overrides.example.json: cópia provisionada é byte-idêntica ao template', () => {
  const template = readRaw(TEMPLATE_EXAMPLE, 'template do exemplo');
  const live = readRaw(LIVE_EXAMPLE, 'cópia provisionada');
  assert.strictEqual(
    live,
    template,
    'drift template×cópia em hooks-overrides.example.json — regenere a cópia ' +
    'a partir de packages/cli/templates/claude/hooks/hooks-overrides.example.json',
  );
  // A cópia também precisa parsear (byte-idêntica implica, mas é barato travar).
  assert.doesNotThrow(() => JSON.parse(live));
});

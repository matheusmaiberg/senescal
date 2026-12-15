/**
 * test/hooks-config-parity.test.mjs — paridade live × template do hooks/config.json
 *
 * Trava a classe de drift da issue #507: a cópia instalada
 * (.claude/hooks/config.json, tracked neste repo) divergia do template
 * (packages/cli/templates/claude/hooks/config.json) — `message` ricos só no
 * live e a rule `issue-state-check` só no template. O próximo
 * `setup run claude` (overwrite é o default, #289) apagaria silenciosamente
 * as mensagens customizadas. Este teste quebra se os dois voltarem a divergir.
 *
 * Comparação por parse (deep-equal), não por bytes: tolera formatação.
 *
 * Estendido na #531 para `engine/runner.mjs` e `entry-points/run.mjs`
 * (drift dessas cópias quebrou o par runner/entry-point na #427 sem teste
 * falhar): comparação de string com normalização só de CRLF→LF — no Windows,
 * autocrlf/checkout e a cópia materializada pelo setup podem gravar finais
 * de linha diferentes sem drift de conteúdo; fora isso, qualquer byte a
 * mais/a menos (inclusive deleção de um dos lados) quebra o par.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
// test/ -> packages/cli/ -> packages/ -> raiz do repo
const REPO_ROOT = path.join(TEST_DIR, '..', '..', '..');
const TEMPLATE_PATH = path.join(
  REPO_ROOT, 'packages', 'cli', 'templates', 'claude', 'hooks', 'config.json',
);
const LIVE_PATH = path.join(REPO_ROOT, '.claude', 'hooks', 'config.json');

function readJson(p, label) {
  assert.ok(fs.existsSync(p), `${label} não encontrado: ${p}`);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

// Pares template×cópia dos arquivos de engine/entry-point (#531).
// `rel` posix só para mensagens; os paths usam path.join (Windows-safe).
const ENGINE_PAIRS = [
  'hooks/engine/runner.mjs',
  'hooks/entry-points/run.mjs',
].map((rel) => ({
  rel,
  template: path.join(REPO_ROOT, 'packages', 'cli', 'templates', 'claude', ...rel.split('/')),
  live: path.join(REPO_ROOT, '.claude', ...rel.split('/')),
}));

function readNormalized(pair, p, label) {
  assert.ok(
    fs.existsSync(p),
    `${label} ausente no par ${pair.rel} (template: ${pair.template} × cópia: ${pair.live}): ${p}`,
  );
  // Só CRLF→LF (ver cabeçalho): nenhuma outra normalização.
  return fs.readFileSync(p, 'utf8').replaceAll('\r\n', '\n');
}

test('hooks/config.json: template e cópia instalada são deep-equal (parse)', () => {
  const template = readJson(TEMPLATE_PATH, 'template');
  const live = readJson(LIVE_PATH, 'cópia instalada');
  assert.deepEqual(
    live,
    template,
    'drift live×template em hooks/config.json — porte os campos da cópia live ' +
    'para o template (packages/cli/templates/claude/hooks/config.json) e ' +
    'regenere a cópia; ver issue #507',
  );
});

test('hooks/config.json: toda rule enabled:true está nos dois lados (sanity)', () => {
  const template = readJson(TEMPLATE_PATH, 'template');
  const live = readJson(LIVE_PATH, 'cópia instalada');

  const enabledSet = (cfg) => new Set(
    Object.entries(cfg.rules ?? {})
      .filter(([, rule]) => rule && rule.enabled === true)
      .map(([name]) => name),
  );
  const fromTemplate = enabledSet(template);
  const fromLive = enabledSet(live);

  for (const name of fromTemplate) {
    assert.ok(fromLive.has(name), `rule enabled '${name}' só no template`);
  }
  for (const name of fromLive) {
    assert.ok(fromTemplate.has(name), `rule enabled '${name}' só na cópia instalada`);
  }
  assert.ok(fromTemplate.size > 0, 'esperava ao menos uma rule enabled no template');
});

for (const pair of ENGINE_PAIRS) {
  test(`${pair.rel}: template e cópia instalada têm conteúdo igual (#531)`, () => {
    const template = readNormalized(pair, pair.template, 'template');
    const live = readNormalized(pair, pair.live, 'cópia instalada');
    assert.equal(
      live,
      template,
      `drift live×template em ${pair.rel} — corrija no template ` +
      `(packages/cli/templates/claude/${pair.rel}) e regenere a cópia ` +
      `(.claude/${pair.rel}); ver issues #531/#427`,
    );
  });
}

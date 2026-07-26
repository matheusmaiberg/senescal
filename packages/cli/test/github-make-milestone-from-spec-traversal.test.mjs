/**
 * Testes de regressão do path traversal em milestone-from-spec (issue #252).
 *
 * O plugin resolvia o diretório da spec com `join()` cru sobre o argumento
 * `<feature>` da CLI. Um `feature` contendo `../` escapava de
 * `docs/especificacoes/` e lia tasks.md/ears.md/prd.md de qualquer lugar do
 * disco. O fix troca o `join` cru por `resolveFeatureDir` (mesmo helper já
 * usado por sync/pr.mjs, sync/spec-pr.mjs e make/issues-from-spec.mjs), que só
 * retorna diretórios REAIS descobertos sob `docs/especificacoes/` — uma
 * string com `../` nunca casa nenhum e o retorno é `null`.
 *
 * Rodar: node --test packages/cli/test/github-make-milestone-from-spec-traversal.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import milestoneFromSpec from '../src/github/make/milestone-from-spec.mjs';
import { resolveFeatureDir } from '../src/lib/specs.mjs';

const REPO_ROOT = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SPECS_ROOT = nodePath.join(REPO_ROOT, 'docs', 'especificacoes');

const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function makeCtx({ positional, flags = {} }) {
  return {
    log: noopLog,
    paths: { root: REPO_ROOT },
    config: {},
    args: { positional, flags, dryRun: flags['dry-run'] === true },
  };
}

// requireToken() honra GH_TOKEN/GITHUB_TOKEN do ambiente ANTES de fazer spawn de
// `gh auth token` — setar um valor fake aqui evita rede/gh real no teste sem
// mockar nenhum módulo (o plugin roda 100% sem stub).
process.env.GH_TOKEN = process.env.GH_TOKEN || 'test-token-milestone-from-spec-252';

test('milestone-from-spec: feature com "../" não escapa de docs/especificacoes/ — plugin falha com "Spec não encontrada", nunca lê arquivo fora da raiz', async () => {
  const malicious = '../../../../etc';

  // resolveFeatureDir isolado: nenhum diretório real casa uma string de traversal.
  assert.equal(resolveFeatureDir(makeCtx({ positional: [malicious], flags: { fase: 1 } }), { featureName: malicious }), null);

  const r = await milestoneFromSpec.run(makeCtx({ positional: [malicious], flags: { fase: 1 } }));
  assert.equal(r.ok, false);
  assert.match(r.message, /Spec não encontrada/);
  assert.match(r.message, /\.\.\/\.\.\/\.\.\/\.\.\/etc/);
  // nunca deve ter montado (nem mencionado) um path de tasks/ears/prd fora de docs/especificacoes/
  assert.doesNotMatch(r.message, /etc[\\/](tasks|ears|prd)\.md/);
});

test('milestone-from-spec: feature válida resolve o MESMO diretório de antes (resolveFeatureDir ≡ join direto) e o plugin não falha por "Spec não encontrada"', async () => {
  const entries = fsSync.readdirSync(SPECS_ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== '_template')
    .map((e) => e.name)
    .sort();
  assert.ok(entries.length > 0, 'docs/especificacoes/ precisa ter ao menos 1 spec real para este teste');
  const feature = entries[0];

  const ctx = makeCtx({ positional: [feature], flags: { fase: 1 } });
  const specDir = resolveFeatureDir(ctx, { featureName: feature });
  // comportamento idêntico ao join() cru anterior, para um argumento legítimo (sem "../")
  assert.equal(specDir, nodePath.join(SPECS_ROOT, feature));

  const tasksContent = fsSync.readFileSync(nodePath.join(specDir, 'tasks.md'), 'utf8');
  const faseMatch = /^##\s+FASE\s+(\d+)\s+—/m.exec(tasksContent);
  assert.ok(faseMatch, `${feature}/tasks.md precisa ter ao menos uma seção "## FASE N —" para este teste`);
  const fase = Number(faseMatch[1]);

  const r = await milestoneFromSpec.run(makeCtx({ positional: [feature], flags: { fase } }));
  assert.doesNotMatch(r.message, /Spec não encontrada/);
});

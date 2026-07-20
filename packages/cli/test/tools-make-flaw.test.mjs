/**
 * test/tools-make-flaw.test.mjs — tools/make/flaw.mjs (issue #190)
 *
 * Cobre as funções puras (render/validate/dedup/flags) e o run() end-to-end
 * contra um `.prismanage/falhas.md` em diretório temporário: append bem-formado,
 * dedup por slug (idempotência), --force e --dry-run. Determinístico — sem
 * timestamp automático (o `--verificado` é passado como flag).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

import flawCmd, {
  renderFlawEntry,
  validateFlaw,
  hasFlawSlug,
  entryFromFlags,
  flagStr,
} from '../src/tools/make/flaw.mjs';

const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpRoot() {
  const root = fsSync.mkdtempSync(nodePath.join(os.tmpdir(), 'flaw-'));
  fsSync.mkdirSync(nodePath.join(root, '.prismanage'), { recursive: true });
  return root;
}

function makeCtx(root, flags = {}, { dryRun = false } = {}) {
  return { log: noopLog, paths: { root }, config: {}, args: { positional: [], flags, dryRun } };
}

function readFalhas(root) {
  const f = nodePath.join(root, '.prismanage', 'falhas.md');
  return fsSync.existsSync(f) ? fsSync.readFileSync(f, 'utf8') : '';
}

/** Conta headings `### [..] <slug> …` — usado para provar não-duplicação. */
function countSlug(content, slug) {
  const re = new RegExp(`^###\\s*\\[[^\\]\\n]*\\]\\s*${slug}\\s`, 'gm');
  return (content.match(re) ?? []).length;
}

const FULL = {
  slug: 'sync-done-so-aceita-pr',
  titulo: 'github sync done só aceita PR',
  onde: 'done.mjs:126-137',
  sintoma: 'passar nº da issue → PR não encontrado',
  fix: 'resolver issue→PR',
  casa: '#180',
};

// ─── funções puras ────────────────────────────────────────────────────────────

test('renderFlawEntry: bloco canônico byte-exato', () => {
  const out = renderFlawEntry({
    sev: 'P0', slug: 'foo-bar', titulo: 'Título',
    onde: 'a.mjs:10', sintoma: 'quebra', fix: 'consertar',
    casa: '#1', verificado: 'sim · fonte 2026-07-19',
  });
  assert.equal(
    out,
    '### [P0] foo-bar — Título\n' +
    '- Onde: a.mjs:10\n' +
    '- Sintoma: quebra\n' +
    '- Fix: consertar\n' +
    '- Casa: #1\n' +
    '- Verificado: sim · fonte 2026-07-19\n',
  );
});

test('flagStr: boolean/ausente vira "" (= faltando); número vira string', () => {
  assert.equal(flagStr(true), '');
  assert.equal(flagStr(false), '');
  assert.equal(flagStr(undefined), '');
  assert.equal(flagStr(null), '');
  assert.equal(flagStr(180), '180');
  assert.equal(flagStr('  x '), 'x');
});

test('hasFlawSlug: casa heading com e sem título; não casa prefixo/ausente', () => {
  const withTitle = '### [P0] sync-done-so-aceita-pr — algo\n- Onde: x\n';
  const noTitle = '### [P2] assert-repo-configured-duplicado\n- Onde: y\n';
  assert.equal(hasFlawSlug(withTitle, 'sync-done-so-aceita-pr'), true);
  assert.equal(hasFlawSlug(noTitle, 'assert-repo-configured-duplicado'), true);
  // prefixo não casa
  assert.equal(hasFlawSlug('### [P0] foobar — t\n', 'foo'), false);
  assert.equal(hasFlawSlug('### [P0] foo-bar — t\n', 'foo'), false);
  // ausente
  assert.equal(hasFlawSlug(withTitle, 'outro-slug'), false);
  assert.equal(hasFlawSlug('', 'foo'), false);
});

test('validateFlaw: campos obrigatórios ausentes → erro com fix_hint', () => {
  const r = validateFlaw({ sev: 'P0', slug: 'x', titulo: '', onde: '', sintoma: 's', fix: 'f', casa: '#1' });
  assert.equal(r.ok, false);
  assert.match(r.message, /obrigatórios ausentes/);
  assert.match(r.message, /titulo/);
  assert.match(r.message, /onde/);
  assert.ok(r.fix_hint);
});

test('validateFlaw: slug inválido e sev inválida são reprovados', () => {
  const bad1 = validateFlaw({ ...FULL, sev: 'P0', slug: 'com espaço', verificado: 'não' });
  assert.equal(bad1.ok, false);
  assert.match(bad1.message, /slug inválido/);

  const bad2 = validateFlaw({ ...FULL, sev: 'P9', slug: 'ok-slug', verificado: 'não' });
  assert.equal(bad2.ok, false);
  assert.match(bad2.message, /severidade inválida/);

  const good = validateFlaw({ ...FULL, sev: 'surface', slug: 'ok-slug', verificado: 'não' });
  assert.equal(good.ok, true);
});

test('entryFromFlags: apelidos EN, normalização de sev e default de verificado', () => {
  const e = entryFromFlags({
    severity: 'p1', slug: 's', title: 'T', where: 'a:1',
    symptom: 'sy', fix: 'fx', home: '#2',
  });
  assert.equal(e.sev, 'P1');
  assert.equal(e.titulo, 'T');
  assert.equal(e.onde, 'a:1');
  assert.equal(e.sintoma, 'sy');
  assert.equal(e.casa, '#2');
  assert.equal(e.verificado, 'não'); // default
  // pt-BR tem precedência quando ambos existem
  const e2 = entryFromFlags({ titulo: 'PT', title: 'EN', sev: 'surface' });
  assert.equal(e2.titulo, 'PT');
  assert.equal(e2.sev, 'surface');
});

// ─── run() end-to-end ─────────────────────────────────────────────────────────

test('run(): appenda entrada bem-formada em .prismanage/falhas.md', async () => {
  const root = tmpRoot();
  const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P0', verificado: 'sim · v 2026-07-19' }));
  assert.equal(res.ok, true);
  assert.equal(res.result, 'appended');

  const content = readFalhas(root);
  assert.match(content, /### \[P0\] sync-done-so-aceita-pr — github sync done só aceita PR/);
  assert.match(content, /- Onde: done\.mjs:126-137/);
  assert.match(content, /- Verificado: sim · v 2026-07-19/);
  assert.equal(countSlug(content, 'sync-done-so-aceita-pr'), 1);
});

test('run(): dedup por slug — segundo append NÃO duplica (idempotente)', async () => {
  const root = tmpRoot();
  const ctx = makeCtx(root, { ...FULL, sev: 'P1' });

  const first = await flawCmd.run(ctx);
  assert.equal(first.result, 'appended');

  const second = await flawCmd.run(ctx);
  assert.equal(second.ok, true);
  assert.equal(second.result, 'skipped');
  assert.match(second.message, /já existe: sync-done-so-aceita-pr/);

  assert.equal(countSlug(readFalhas(root), 'sync-done-so-aceita-pr'), 1);
});

test('run(): --force reescreve mesmo com slug existente', async () => {
  const root = tmpRoot();
  await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P1' }));
  const forced = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P1', force: true }));
  assert.equal(forced.ok, true);
  assert.equal(forced.result, 'forced');
  assert.equal(countSlug(readFalhas(root), 'sync-done-so-aceita-pr'), 2);
});

test('run(): --dry-run não grava arquivo', async () => {
  const root = tmpRoot();
  const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P0' }, { dryRun: true }));
  assert.equal(res.ok, true);
  assert.equal(res.result, 'dry-run');
  assert.equal(readFalhas(root), '');
});

test('run(): separa entradas por linha em branco quando o arquivo já tem conteúdo', async () => {
  const root = tmpRoot();
  await flawCmd.run(makeCtx(root, { ...FULL, slug: 'primeiro-slug', sev: 'P0' }));
  await flawCmd.run(makeCtx(root, { ...FULL, slug: 'segundo-slug', sev: 'P1' }));
  const content = readFalhas(root);
  assert.match(content, /\n\n### \[P1\] segundo-slug /);
  assert.equal(countSlug(content, 'primeiro-slug'), 1);
  assert.equal(countSlug(content, 'segundo-slug'), 1);
});

test('run(): campos obrigatórios ausentes → ok:false com fix_hint, sem gravar', async () => {
  const root = tmpRoot();
  const res = await flawCmd.run(makeCtx(root, { slug: 'so-slug', sev: 'P0' }));
  assert.equal(res.ok, false);
  assert.ok(res.fix_hint);
  assert.equal(readFalhas(root), '');
});

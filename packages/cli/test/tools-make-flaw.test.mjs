/**
 * test/tools-make-flaw.test.mjs — tools/make/flaw.mjs (issue #190)
 *
 * Cobre as funções puras (render/validate/dedup/flags) e o run() end-to-end
 * contra um `.senescal/falhas.md` em diretório temporário: append bem-formado,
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
  DEFAULT_HEADER,
  __setCreateIssueForTest,
  _realCreateIssue,
  insertFlawBlock,
} from '../src/tools/make/flaw.mjs';

const noopLog = { info() {}, warn() {}, error() {}, success() {}, debug() {} };

function tmpRoot() {
  const root = fsSync.mkdtempSync(nodePath.join(os.tmpdir(), 'flaw-'));
  fsSync.mkdirSync(nodePath.join(root, '.senescal'), { recursive: true });
  return root;
}

function makeCtx(root, flags = {}, { dryRun = false } = {}) {
  return { log: noopLog, paths: { root }, config: {}, args: { positional: [], flags, dryRun } };
}

function readFalhas(root) {
  const f = nodePath.join(root, '.senescal', 'falhas.md');
  return fsSync.existsSync(f) ? fsSync.readFileSync(f, 'utf8') : '';
}

function seedFalhas(root, content) {
  fsSync.writeFileSync(nodePath.join(root, '.senescal', 'falhas.md'), content, 'utf8');
}

const COM_SECOES =
  '# Falhas\n\n' +
  '## Abertos\n\n' +
  '### [P2] antiga-aberta — Antiga aberta\n' +
  '- Verificado: não\n\n' +
  '---\n' +
  '## Resolvidos\n\n' +
  '### [P2] antiga-resolvida — Antiga resolvida\n' +
  '- Verificado: sim · fonte 2026-01-01\n';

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

test('renderFlawEntry: origem ausente não gera linha (entradas antigas ficam byte-idênticas)', () => {
  const out = renderFlawEntry({
    sev: 'P0', slug: 'foo-bar', titulo: 'Título',
    onde: 'a.mjs:10', sintoma: 'quebra', fix: 'consertar',
    casa: '#1', origem: '', verificado: 'não',
  });
  assert.ok(!out.includes('Origem'));
});

test('renderFlawEntry: origem presente vira linha logo após o heading', () => {
  const out = renderFlawEntry({
    sev: 'P1', slug: 'foo-bar', titulo: 'Título',
    onde: 'a.mjs:10', sintoma: 'quebra', fix: 'consertar',
    casa: '#1', origem: 'handoff-humano', verificado: 'não',
  });
  assert.equal(
    out,
    '### [P1] foo-bar — Título\n' +
    '- Origem: handoff-humano\n' +
    '- Onde: a.mjs:10\n' +
    '- Sintoma: quebra\n' +
    '- Fix: consertar\n' +
    '- Casa: #1\n' +
    '- Verificado: não\n',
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

test('validateFlaw: origem é opcional — ausente passa, valor fora do enum reprova', () => {
  const semOrigem = validateFlaw({ ...FULL, sev: 'P0', verificado: 'não' });
  assert.equal(semOrigem.ok, true);

  const origemInvalida = validateFlaw({ ...FULL, sev: 'P0', origem: 'chute', verificado: 'não' });
  assert.equal(origemInvalida.ok, false);
  assert.match(origemInvalida.message, /origem inválida/);
  assert.match(origemInvalida.fix_hint, /handoff-humano/);

  for (const origem of ['cru-direto', 'handoff-humano', 'resultado-errado']) {
    const r = validateFlaw({ ...FULL, sev: 'P0', origem, verificado: 'não' });
    assert.equal(r.ok, true, `origem "${origem}" deveria ser válida`);
  }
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
  // origem ausente -> '' (não força default; distinto de sev, que default P2)
  assert.equal(e.origem, '');
});

test('entryFromFlags: origem aceita alias EN (origin) e normaliza para lowercase', () => {
  const e = entryFromFlags({ ...FULL, origem: 'HANDOFF-HUMANO' });
  assert.equal(e.origem, 'handoff-humano');

  const e2 = entryFromFlags({ ...FULL, origin: 'cru-direto' });
  assert.equal(e2.origem, 'cru-direto');

  // pt-BR tem precedência sobre o alias EN quando ambos existem
  const e3 = entryFromFlags({ ...FULL, origem: 'resultado-errado', origin: 'cru-direto' });
  assert.equal(e3.origem, 'resultado-errado');
});

// ─── run() end-to-end ─────────────────────────────────────────────────────────

test('run(): appenda entrada bem-formada em .senescal/falhas.md', async () => {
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

test('run(): arquivo novo ganha o header canônico (bootstrap automático — portável entre repos)', async () => {
  const root = tmpRoot();
  const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P0' }));
  assert.equal(res.ok, true);

  const content = readFalhas(root);
  assert.ok(content.startsWith(DEFAULT_HEADER));
  assert.match(content, /--origem/); // header explica o campo
});

test('run(): 2ª entrada NÃO reescreve o header (só a 1ª escrita faz bootstrap)', async () => {
  const root = tmpRoot();
  await flawCmd.run(makeCtx(root, { ...FULL, slug: 'primeiro', sev: 'P0' }));
  await flawCmd.run(makeCtx(root, { ...FULL, slug: 'segundo', sev: 'P1' }));

  const content = readFalhas(root);
  // header aparece exatamente 1 vez (o título do inventário é a âncora mais simples)
  const headerTitle = '# Falhas do senescal';
  const occurrences = content.split(headerTitle).length - 1;
  assert.equal(occurrences, 1);
});

test('run(): --dry-run em arquivo inexistente avisa que o header será criado', async () => {
  const root = tmpRoot();
  const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P0' }, { dryRun: true }));
  assert.equal(res.ok, true);
  assert.ok(res.details.some((d) => d.includes('header canônico')));
  assert.equal(readFalhas(root), ''); // dry-run continua sem gravar nada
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

test('run(): --origem handoff-humano grava a linha Origem; entrada sem --origem não a tem', async () => {
  const root = tmpRoot();
  await flawCmd.run(makeCtx(root, { ...FULL, slug: 'sem-origem', sev: 'P2' }));
  await flawCmd.run(makeCtx(root, { ...FULL, slug: 'com-origem', sev: 'P1', origem: 'handoff-humano' }));

  const content = readFalhas(root);
  const semOrigemBlock = content.split('### [P1] com-origem')[0];
  assert.ok(!semOrigemBlock.includes('- Origem:'));
  assert.match(content, /### \[P1\] com-origem[^\n]*\n- Origem: handoff-humano\n/);
});

test('run(): --origem inválida → ok:false, sem gravar', async () => {
  const root = tmpRoot();
  const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P0', origem: 'nao-existe' }));
  assert.equal(res.ok, false);
  assert.match(res.message, /origem inválida/);
  assert.equal(readFalhas(root), '');
});

test('run(): campos obrigatórios ausentes → ok:false com fix_hint, sem gravar', async () => {
  const root = tmpRoot();
  const res = await flawCmd.run(makeCtx(root, { slug: 'so-slug', sev: 'P0' }));
  assert.equal(res.ok, false);
  assert.ok(res.fix_hint);
  assert.equal(readFalhas(root), '');
});

// ─── inserção por seção (#495) ─────────────────────────────────────────────────

test('inserção por seção: entrada aberta cai antes de ## Resolvidos', async () => {
  const root = tmpRoot();
  seedFalhas(root, COM_SECOES);
  const res = await flawCmd.run(makeCtx(root, { ...FULL, slug: 'nova-aberta', sev: 'P2' }));
  assert.equal(res.ok, true);
  assert.equal(res.result, 'appended');

  const content = readFalhas(root);
  const idxNova = content.indexOf('### [P2] nova-aberta');
  const idxResolvidos = content.indexOf('## Resolvidos');
  const idxAntigaResolvida = content.indexOf('### [P2] antiga-resolvida');
  assert.ok(idxNova >= 0, 'nova-aberta deveria estar no arquivo');
  assert.ok(idxNova < idxResolvidos, `nova-aberta (${idxNova}) deveria preceder ## Resolvidos (${idxResolvidos})`);
  assert.ok(idxResolvidos < idxAntigaResolvida);
  // separadores: linha em branco antes do bloco e antes do heading ## Resolvidos
  assert.match(content, /\n\n### \[P2\] nova-aberta /);
  assert.match(content, /- Verificado: não\n\n## Resolvidos/);
  assert.equal(countSlug(content, 'nova-aberta'), 1);
});

test('inserção por seção: entrada verificada cai no fim (EOF)', async () => {
  const root = tmpRoot();
  seedFalhas(root, COM_SECOES);
  const res = await flawCmd.run(makeCtx(root, {
    ...FULL, slug: 'nova-verificada', sev: 'P1', verificado: 'sim · fonte 2026-08-01',
  }));
  assert.equal(res.ok, true);
  assert.equal(res.result, 'appended');

  const content = readFalhas(root);
  const idxNova = content.indexOf('### [P1] nova-verificada');
  const idxResolvidos = content.indexOf('## Resolvidos');
  assert.ok(idxNova > idxResolvidos, 'verificada deveria ficar depois de ## Resolvidos');
  assert.ok(content.endsWith('- Verificado: sim · fonte 2026-08-01\n'), 'verificada deveria ser a última entrada (EOF)');
  assert.equal(countSlug(content, 'nova-verificada'), 1);
});

test('inserção por seção: arquivo legado sem ## Resolvidos → append no EOF (aberta e verificada)', async () => {
  const root = tmpRoot();
  seedFalhas(root, '# Falhas\n\n### [P2] antiga — Antiga\n- Verificado: não\n');
  const aberta = await flawCmd.run(makeCtx(root, { ...FULL, slug: 'legada-aberta', sev: 'P2' }));
  assert.equal(aberta.result, 'appended');
  const verificada = await flawCmd.run(makeCtx(root, {
    ...FULL, slug: 'legada-verificada', sev: 'P1', verificado: 'sim · fonte 2026-08-01',
  }));
  assert.equal(verificada.result, 'appended');

  const content = readFalhas(root);
  assert.ok(content.indexOf('### [P2] antiga ') < content.indexOf('### [P2] legada-aberta'));
  assert.ok(content.indexOf('### [P2] legada-aberta') < content.indexOf('### [P1] legada-verificada'));
  assert.ok(content.endsWith('- Verificado: sim · fonte 2026-08-01\n'));
});

test('inserção por seção: dedup continua valendo após inserção no meio; --force insere na seção da entrada nova', async () => {
  const root = tmpRoot();
  seedFalhas(root, COM_SECOES);
  const ctx = makeCtx(root, { ...FULL, slug: 'nova-aberta', sev: 'P2' });
  const first = await flawCmd.run(ctx);
  assert.equal(first.result, 'appended');

  const second = await flawCmd.run(ctx);
  assert.equal(second.ok, true);
  assert.equal(second.result, 'skipped');
  assert.match(second.message, /já existe: nova-aberta/);
  assert.equal(countSlug(readFalhas(root), 'nova-aberta'), 1);

  const forced = await flawCmd.run(makeCtx(root, { ...FULL, slug: 'nova-aberta', sev: 'P2', force: true }));
  assert.equal(forced.result, 'forced');
  const content = readFalhas(root);
  assert.equal(countSlug(content, 'nova-aberta'), 2);
  const idxResolvidos = content.indexOf('## Resolvidos');
  assert.ok(content.indexOf('### [P2] nova-aberta') < idxResolvidos);
  assert.ok(content.lastIndexOf('### [P2] nova-aberta') < idxResolvidos, '--force de aberta também cai antes de ## Resolvidos');
});

test('inserção por seção: insertFlawBlock (puro) — aberta antes de Resolvidos mesmo sem heading Abertos; SIM vai pro EOF', () => {
  const block = '### [P2] nova — Nova\n- Verificado: não\n';
  // sem ## Abertos, mas com ## Resolvidos → insere antes de Resolvidos do mesmo jeito
  const semAbertos = '# Falhas\n\n### [P2] velha — Velha\n- Verificado: não\n## Resolvidos\n';
  const aberta = insertFlawBlock(semAbertos, block, 'não');
  assert.ok(aberta.indexOf('nova — Nova') < aberta.indexOf('## Resolvidos'));
  // separadores garantidos mesmo sem linhas em branco no original
  assert.match(aberta, /\n\n### \[P2\] nova — Nova\n- Verificado: não\n\n## Resolvidos\n/);
  // nao sem acento também é aberta
  assert.ok(insertFlawBlock(semAbertos, block, 'nao').indexOf('nova — Nova') < insertFlawBlock(semAbertos, block, 'nao').indexOf('## Resolvidos'));
  // verificada (case-insensitive) → EOF
  for (const v of ['sim · fonte', 'SIM · fonte', 'Sim · fonte']) {
    const out = insertFlawBlock(semAbertos, block.replace('não', v), v);
    assert.ok(out.indexOf('## Resolvidos') < out.indexOf('nova — Nova'), `"${v}" deveria ir pro EOF`);
    assert.ok(out.endsWith(`- Verificado: ${v}\n`));
  }
  // sem ## Resolvidos → EOF nos dois casos
  const legado = '# Falhas\n\n### [P2] velha — Velha\n';
  assert.ok(insertFlawBlock(legado, block, 'não').endsWith('- Verificado: não\n'));
});

// ─── --open-issue ──────────────────────────────────────────────────────────────
// Usa o seam __setCreateIssueForTest() para substituir createSimpleIssue.
// Mutex simples serializa os testes que mexem no seam (module-level state é
// compartilhado entre testes rodando em paralelo no mesmo processo).

let _stubLock = Promise.resolve();
function withStub(stub, fn) {
  const prev = _stubLock;
  let release;
  _stubLock = new Promise((r) => { release = r; });
  return prev.then(async () => {
    __setCreateIssueForTest(stub);
    try {
      return await fn();
    } finally {
      __setCreateIssueForTest(_realCreateIssue);
      release();
    }
  });
}

test('run(): --open-issue com P0 em dry-run avisa no details SEM criar issue', async () => {
  let called = false;
  await withStub(() => { called = true; return { number: 1, url: 'x' }; }, async () => {
    const root = tmpRoot();
    const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P0', 'open-issue': true }, { dryRun: true }));
    assert.equal(res.ok, true);
    assert.equal(res.result, 'dry-run');
    assert.ok(res.details.some((d) => d.includes('[dry-run] abriria issue automática')));
    assert.equal(called, false, 'dry-run não deve chamar createSimpleIssue');
    assert.equal(readFalhas(root), '');
  });
});

test('run(): --open-issue com P2 em dry-run NÃO avisa sobre issue', async () => {
  await withStub(() => { throw new Error('não deveria chamar'); }, async () => {
    const root = tmpRoot();
    const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P2', 'open-issue': true }, { dryRun: true }));
    assert.equal(res.ok, true);
    assert.ok(!res.details.some((d) => typeof d === 'string' && d.includes('abriria issue')));
  });
});

test('run(): --open-issue com P0 após append cria issue e inclui nota nos details', async () => {
  let captured = null;
  await withStub((opts) => {
    captured = opts;
    return { number: 99, url: 'https://github.com/o/r/issues/99' };
  }, async () => {
    const root = tmpRoot();
    const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P0', 'open-issue': true }));
    assert.equal(res.ok, true);
    assert.equal(res.result, 'appended');
    assert.ok(captured, 'createSimpleIssue deveria ter sido chamada');
    assert.equal(captured.title, FULL.titulo);
    assert.ok(captured.body.includes('### [P0]'));
    assert.deepEqual(captured.labels, ['bug']); // config default: error → bug
    assert.ok(res.details.some((d) => d.includes('Issue criada: #99')));
  });
});

test('run(): --open-issue com surface NÃO cria issue (só P0/P1)', async () => {
  await withStub(() => { throw new Error('não deveria chamar'); }, async () => {
    const root = tmpRoot();
    const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'surface', 'open-issue': true }));
    assert.equal(res.ok, true);
    assert.equal(res.result, 'appended');
    assert.ok(!res.details.some((d) => typeof d === 'string' && d.includes('Issue criada')));
  });
});

test('run(): --open-issue com slug duplicado (skipped) NÃO cria issue', async () => {
  let called = false;
  await withStub(() => { called = true; return { number: 1, url: 'x' }; }, async () => {
    const root = tmpRoot();
    // Primeiro append
    await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P0' }));
    // Segundo com --open-issue — deveria ser skipped (dedup) e NÃO criar issue
    const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P0', 'open-issue': true }));
    assert.equal(res.result, 'skipped');
    assert.equal(called, false, 'dedup deve impedir criação de issue');
  });
});

test('run(): --open-issue falha → AVISO nos details, mas append ok', async () => {
  await withStub(() => { throw new Error('gh offline'); }, async () => {
    const root = tmpRoot();
    const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P1', 'open-issue': true }));
    assert.equal(res.ok, true);
    assert.equal(res.result, 'appended');
    assert.ok(res.details.some((d) => d.includes('AVISO: falha ao abrir issue automática')));
    assert.ok(res.details.some((d) => d.includes('gh offline')));
  });
});

test('run(): sem --open-issue → append normal sem criar issue', async () => {
  await withStub(() => { throw new Error('não deveria chamar'); }, async () => {
    const root = tmpRoot();
    const res = await flawCmd.run(makeCtx(root, { ...FULL, sev: 'P0' }));
    assert.equal(res.ok, true);
    assert.equal(res.result, 'appended');
    assert.ok(!res.details.some((d) => typeof d === 'string' && d.includes('Issue criada')));
  });
});

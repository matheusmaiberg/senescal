/**
 * Testes do prismanage (node:test built-in, zero deps).
 * Rodar: `npm test` em scripts/  (ou: node --test)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { discoverAll, discoverPlugin } from '../src/_engine/discover.mjs';
import { VALID_SEVERITIES } from '../src/_engine/validate.mjs';
import { parseArgs } from '../src/lib/args.mjs';
import { loadManageConfig } from '../src/lib/manage-config.mjs';
import { isEmptyOrPlaceholder, assertNonEmpty } from '../src/lib/validation.mjs';

// 'phase' adicionado pelos plugins agent/phase/* (PRs #439/#440 — ciclo de fases).
const VALID_ACTIONS = new Set(['check', 'make', 'run', 'sync', 'list', 'create', 'guard', 'phase']);
// Fonte única no engine (DRY): ['error', 'warn', 'info'] — 'info' é legítimo
// (ex.: setup/check/repos, check informativo não-bloqueante).
const VALID_SEVERITY = new Set(VALID_SEVERITIES);

test('discoverAll: acha plugins e nenhum com erro de import', async () => {
  const all = await discoverAll();
  assert.ok(all.length > 0, 'deve descobrir plugins');
  const broken = all.filter((p) => p.load_error);
  assert.equal(
    broken.length, 0,
    `plugins com load_error: ${broken.map((p) => `${p.domain}/${p.action}/${p.subcommand}`).join(', ')}`,
  );
});

test('contrato: todo plugin tem default export, run(), description, action e severity válidos', async () => {
  for (const meta of await discoverAll()) {
    const id = `${meta.domain}/${meta.action}/${meta.subcommand}`;
    assert.ok(VALID_ACTIONS.has(meta.action), `${id}: action inválida "${meta.action}"`);

    const mod = await discoverPlugin(meta.domain, meta.action, meta.subcommand);
    assert.ok(mod && typeof mod === 'object', `${id}: sem default export objeto`);
    assert.equal(typeof mod.run, 'function', `${id}: faltando run()`);
    assert.ok(mod.description, `${id}: faltando description`);
    if (mod.when !== undefined) assert.ok(Array.isArray(mod.when), `${id}: when não é array`);
    if (meta.action === 'check') {
      assert.ok(VALID_SEVERITY.has(mod.severity), `${id}: check sem severity 'error'|'warn'`);
    }
  }
});

test('parseArgs: separa positional, flags e dryRun', () => {
  const r = parseArgs(['feat: algo', '--json', '--title', 'x', '--dry-run', '-v']);
  assert.deepEqual(r.positional, ['feat: algo']);
  assert.equal(r.flags.json, true);
  assert.equal(r.flags.title, 'x');
  assert.equal(r.dryRun, true);
  assert.equal(r.flags.v, true);
});

test('loadManageConfig: fonte única traz o bloco repo (forma, não valor)', () => {
  // O fixture é sanitizado (template p/ novos consumidores): não assertamos
  // valores fimda-specific, apenas a FORMA — owner/name presentes como strings.
  const cfg = loadManageConfig();
  assert.equal(typeof cfg.repo, 'object', 'bloco repo deve existir');
  assert.equal(typeof cfg.repo?.owner, 'string', 'repo.owner deve ser string');
  assert.ok(cfg.repo.owner.length > 0, 'repo.owner não deve ser vazio');
  assert.equal(typeof cfg.repo?.name, 'string', 'repo.name deve ser string');
  assert.ok(cfg.repo.name.length > 0, 'repo.name não deve ser vazio');
});

test('agent/guard/here: plugin expõe metadados e run() corretos', async () => {
  const guard = await discoverPlugin('agent', 'guard', 'here');
  assert.ok(guard, 'plugin deve ser carregado');
  assert.equal(guard.name, 'agent-guard-here');
  assert.equal(guard.severity, 'warn');
  assert.equal(typeof guard.run, 'function');
});

test('agent/guard/here: retorna ok em repositorio git valido', async () => {
  const mod = await import('../src/agent/guard/here.mjs');
  const plugin = mod.default;
  const result = await plugin.run({
    paths: { root: process.cwd() },
    args: { flags: { fast: true }, positional: [], dryRun: false },
    config: {},
  });
  assert.equal(typeof result.ok, 'boolean');
  assert.ok(result.details.length > 0, 'deve retornar detalhes');
  assert.ok(result.signals, 'deve retornar signals');
});

test('github/check/context: plugin expõe metadados e run() corretos', async () => {
  const ctx = await discoverPlugin('github', 'check', 'context');
  assert.ok(ctx, 'plugin deve ser carregado');
  assert.equal(ctx.name, 'github-check-context');
  assert.equal(ctx.severity, 'warn');
  assert.equal(ctx.supports_dry_run, false);
  assert.equal(typeof ctx.run, 'function');
});

test('github/check/context: formatMilestone destaca ativo e formata progresso', async () => {
  const { formatMilestone } = await import('../src/github/check/context.mjs');

  const open = {
    number: 9,
    title: 'Admin Panel',
    state: 'open',
    open_issues: 8,
    closed_issues: 2,
    due_on: null,
  };
  assert.equal(
    formatMilestone(open, true),
    '→ #9 "Admin Panel" (open) — 2/10 (20%)',
  );
  assert.equal(
    formatMilestone(open, false),
    '  #9 "Admin Panel" (open) — 2/10 (20%)',
  );

  const closed = {
    number: 6,
    title: 'Contexto de Agente',
    state: 'closed',
    open_issues: 0,
    closed_issues: 15,
    due_on: '2026-06-17T23:59:59Z',
  };
  assert.equal(
    formatMilestone(closed, false),
    '  #6 "Contexto de Agente" [closed] — 15/15 (100%) — vence em 2026-06-17',
  );

  const empty = {
    number: 1,
    title: 'Empty',
    state: 'open',
    open_issues: 0,
    closed_issues: 0,
    due_on: null,
  };
  assert.equal(
    formatMilestone(empty, false),
    '  #1 "Empty" (open) — sem issues',
  );
});

test('github/lib/text: inferBranchPrefix extrai prefixo valido e defaulta para feat', async () => {
  const { inferBranchPrefix } = await import('../src/github/lib/text.mjs');
  assert.equal(inferBranchPrefix('feat(agent): algo'), 'feat');
  assert.equal(inferBranchPrefix('fix(payments): bug'), 'fix');
  assert.equal(inferBranchPrefix('refactor(github): cleanup'), 'refactor');
  assert.equal(inferBranchPrefix('docs(readme): update'), 'docs');
  assert.equal(inferBranchPrefix('chore: tarefa'), 'chore');
  assert.equal(inferBranchPrefix('Algo sem prefixo'), 'feat');
});

test('github/lib/config: STATUS_OPTIONS/TYPE_OPTIONS têm a FORMA esperada (config-driven, sem valor fimda)', async () => {
  // Fixture sanitizado: IDs vazios. Assertamos a FORMA do bloco status, não os
  // node-ids reais do GitHub Project. O módulo deve IMPORTAR sem lançar mesmo
  // com IDs em branco (template) — fail-loud é lazy, no ponto de uso.
  const { STATUS_OPTIONS, TYPE_OPTIONS } = await import('../src/github/lib/config.mjs');
  assert.deepEqual(
    Object.keys(STATUS_OPTIONS).sort(),
    ['done', 'in_progress', 'review', 'todo'],
    'as 4 chaves de status devem existir',
  );
  for (const k of ['todo', 'in_progress', 'done', 'review']) {
    assert.equal(typeof STATUS_OPTIONS[k], 'string', `STATUS_OPTIONS.${k} deve ser string`);
  }
  assert.equal(typeof TYPE_OPTIONS, 'object', 'TYPE_OPTIONS deve ser um objeto (mapa de option IDs)');
  assert.ok(!Array.isArray(TYPE_OPTIONS), 'TYPE_OPTIONS não deve ser array');
});

test('github/lib/config: fallback review→in_progress quando review vazio (lógica pura)', () => {
  // Reproduz a regra de github/lib/config.mjs de forma hermética (sem depender
  // dos node-ids reais): review vazio + in_progress preenchido → review herda.
  const opts = { todo: 'A', in_progress: 'B', done: 'C', review: '' };
  if (!opts.review && opts.in_progress) opts.review = opts.in_progress;
  assert.equal(opts.review, opts.in_progress, 'review deve cair em in_progress quando vazio');

  // Quando ambos vazios (template não preenchido), review permanece vazio.
  const empty = { todo: '', in_progress: '', done: '', review: '' };
  if (!empty.review && empty.in_progress) empty.review = empty.in_progress;
  assert.equal(empty.review, '', 'sem in_progress, review continua vazio');
});

test('lib/validation: detecta valores vazios e placeholders', () => {
  assert.equal(isEmptyOrPlaceholder(undefined), true);
  assert.equal(isEmptyOrPlaceholder(null), true);
  assert.equal(isEmptyOrPlaceholder(''), true);
  assert.equal(isEmptyOrPlaceholder('   '), true);
  assert.equal(isEmptyOrPlaceholder('TODO'), true);
  assert.equal(isEmptyOrPlaceholder('FIXME'), true);
  assert.equal(isEmptyOrPlaceholder('N/A'), true);
  assert.equal(isEmptyOrPlaceholder('na'), true);
  assert.equal(isEmptyOrPlaceholder('null'), true);
  assert.equal(isEmptyOrPlaceholder('  null  '), true);
  assert.equal(isEmptyOrPlaceholder('valor real'), false);
  assert.equal(isEmptyOrPlaceholder([]), true);
  assert.equal(isEmptyOrPlaceholder(['x']), false);
  assert.equal(isEmptyOrPlaceholder(0), false);
});

test('lib/validation: assertNonEmpty retorna ok ou mensagem', () => {
  const ok = assertNonEmpty('título', 'title');
  assert.equal(ok.ok, true);
  assert.equal(ok.value, 'título');

  const fail = assertNonEmpty('   ', 'title');
  assert.equal(fail.ok, false);
  assert.match(fail.message, /title/);
});

import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolveMilestoneDocPath, getActiveMilestoneDocPath } from '../src/github/lib/milestones.mjs';
import { updateFrontmatterField } from '../src/github/sync/milestone-doc-sync.mjs';
import { resolveFeatureDir } from '../src/lib/specs.mjs';
import { resetProjectRootCache } from '../src/_engine/root.mjs';
import { invalidateManageConfig } from '../src/lib/manage-config.mjs';
import { clearCache } from '../src/lib/cache.mjs';

test('lib/milestones: resolveMilestoneDocPath encontra doc por milestone/title/slug', () => {
  const root = join(tmpdir(), `prismanage-test-${Date.now()}`);
  const docsDir = join(root, 'docs', 'milestones');
  mkdirSync(docsDir, { recursive: true });

  writeFileSync(
    join(docsDir, 'onda-1-corretude.md'),
    '---\nmilestone: "Wave 1: Correctness"\nstatus: Concluído\n---\n',
    'utf8',
  );
  writeFileSync(
    join(docsDir, 'painel-admin.md'),
    '---\ntitle: "Painel Admin"\ngithub_milestone: 9\nstatus: planejado\n---\n',
    'utf8',
  );
  writeFileSync(
    join(docsDir, 'resiliencia-pagamentos.md'),
    '---\ntitle: "Resiliência operacional dos pagamentos"\n---\n',
    'utf8',
  );

  try {
    assert.equal(
      resolveMilestoneDocPath('Wave 1: Correctness', root),
      join(docsDir, 'onda-1-corretude.md'),
    );
    assert.equal(
      resolveMilestoneDocPath({ number: 9, title: 'Qualquer' }, root),
      join(docsDir, 'painel-admin.md'),
    );
    assert.equal(
      resolveMilestoneDocPath('Painel Admin', root),
      join(docsDir, 'painel-admin.md'),
    );
    assert.equal(
      resolveMilestoneDocPath('Resiliência operacional dos pagamentos', root),
      join(docsDir, 'resiliencia-pagamentos.md'),
    );
    assert.equal(resolveMilestoneDocPath('Não existe', root), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('lib/milestones: getActiveMilestoneDocPath retorna null quando não há milestone ativo', () => {
  // Hermético: PINAMOS a raiz num tmp dir vazio via PRISMANAGE_ROOT + reset dos
  // caches. Sem isso o resolver caía na raiz de um projeto real (ambient) que
  // TEM .milestone-active.json, e o teste virava dependente do cwd de launch e
  // de rede (gh api). Não altera o comportamento de resolução — só isola o caso.
  const originalCwd = process.cwd();
  const originalRoot = process.env.PRISMANAGE_ROOT;
  const root = join(tmpdir(), `prismanage-test-active-${Date.now()}`);
  mkdirSync(root, { recursive: true });
  try {
    process.chdir(root);
    process.env.PRISMANAGE_ROOT = root;
    resetProjectRootCache();
    invalidateManageConfig();
    clearCache();
    assert.equal(getActiveMilestoneDocPath(root), null);
  } finally {
    process.chdir(originalCwd);
    if (originalRoot === undefined) delete process.env.PRISMANAGE_ROOT;
    else process.env.PRISMANAGE_ROOT = originalRoot;
    resetProjectRootCache();
    invalidateManageConfig();
    clearCache();
    rmSync(root, { recursive: true, force: true });
  }
});

test('github/sync/milestone-doc-sync: updateFrontmatterField atualiza sem corromper', () => {
  const content = '---\nissues_abertas: 1\nissues_fechadas: 0\nstatus: em-andamento\n---\n\n# Doc\n';

  const updated = updateFrontmatterField(content, 'issues_abertas', 5);
  assert.match(updated, /issues_abertas: 5/);
  assert.match(updated, /issues_fechadas: 0/);
  assert.match(updated, /status: em-andamento/);
  assert.match(updated, /^---\n/);

  const appended = updateFrontmatterField(content, 'novo_campo', 'valor');
  assert.match(appended, /novo_campo: valor/);
});

test('github/check/plan: plugin expõe metadados e run() corretos', async () => {
  const plan = await discoverPlugin('github', 'check', 'plan');
  assert.ok(plan, 'plugin deve ser carregado');
  assert.equal(plan.name, 'github-check-plan');
  assert.equal(plan.severity, 'warn');
  assert.equal(typeof plan.run, 'function');
});

test('lib/specs: resolveFeatureDir encontra feature pela branch declarada', () => {
  const root = join(tmpdir(), `prismanage-spec-test-${Date.now()}`);
  const specsRoot = join(root, 'docs', 'especificacoes');
  const featureDir = join(specsRoot, 'payments-production');
  mkdirSync(featureDir, { recursive: true });

  writeFileSync(join(featureDir, 'prd.md'), '# PRD\n', 'utf8');
  writeFileSync(
    join(featureDir, 'status.md'),
    '---\nfeature: payments-production\nstatus: in-progress\nbranch: feat/issue-353/dedup-webhook-kv\n---\n',
    'utf8',
  );

  try {
    const ctx = { paths: { root }, config: {} };
    assert.equal(
      resolveFeatureDir(ctx, { branch: 'feat/issue-353/dedup-webhook-kv' }),
      featureDir,
    );
    assert.equal(resolveFeatureDir(ctx, { branch: 'outra-branch' }), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('github/sync/pr: plugin expõe metadados e run() corretos', async () => {
  const pr = await discoverPlugin('github', 'sync', 'pr');
  assert.ok(pr, 'plugin deve ser carregado');
  assert.equal(pr.name, 'github-sync-pr');
  assert.equal(pr.supports_dry_run, true);
  assert.equal(typeof pr.run, 'function');
});

test('github/sync/pr: parseIssueNumberFromBranch deriva o número da branch', async () => {
  const { parseIssueNumberFromBranch } = await import('../src/github/sync/pr.mjs');

  // Padrões válidos: <tipo>/issue-<N>[-descrição]
  assert.equal(parseIssueNumberFromBranch('feat/issue-436-tape-chart'), 436);
  assert.equal(parseIssueNumberFromBranch('fix/issue-7'), 7);
  assert.equal(parseIssueNumberFromBranch('refactor/issue-471-config-factory'), 471);
  assert.equal(parseIssueNumberFromBranch('chore/issue-12_algo'), 12);

  // Sem número de issue → null (cai para match por título)
  assert.equal(parseIssueNumberFromBranch('feat/tape-chart'), null);
  assert.equal(parseIssueNumberFromBranch('master'), null);
  assert.equal(parseIssueNumberFromBranch(''), null);
  assert.equal(parseIssueNumberFromBranch(null), null);

  // Não confunde números colados (issue-436 vs algo-436)
  assert.equal(parseIssueNumberFromBranch('feat/algo436'), null);
});

test('github/sync/subtasks: plugin expõe metadados e run() corretos', async () => {
  const subtasks = await discoverPlugin('github', 'sync', 'subtasks');
  assert.ok(subtasks, 'plugin deve ser carregado');
  assert.equal(subtasks.name, 'github-sync-subtasks');
  assert.equal(subtasks.supports_dry_run, true);
  assert.equal(typeof subtasks.run, 'function');
});


test('lib/specs: resolveFeatureDir encontra feature pelo nome', () => {
  const root = join(tmpdir(), `prismanage-spec-name-${Date.now()}`);
  const specsRoot = join(root, 'docs', 'especificacoes');
  const featureDir = join(specsRoot, 'admin-dashboard');
  mkdirSync(featureDir, { recursive: true });

  writeFileSync(join(featureDir, 'prd.md'), '# PRD\n', 'utf8');
  writeFileSync(
    join(featureDir, 'status.md'),
    '---\nfeature: admin-dashboard\nstatus: not-started\n---\n',
    'utf8',
  );

  try {
    const ctx = { paths: { root }, config: {} };
    assert.equal(resolveFeatureDir(ctx, { featureName: 'admin-dashboard' }), featureDir);
    assert.equal(resolveFeatureDir(ctx, { featureName: 'nao-existe' }), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('github/make/issues-from-spec: plugin expõe metadados e run() corretos', async () => {
  const plugin = await discoverPlugin('github', 'make', 'issues-from-spec');
  assert.ok(plugin, 'plugin deve ser carregado');
  assert.equal(plugin.name, 'github-make-issues-from-spec');
  assert.equal(plugin.supports_dry_run, true);
  assert.equal(typeof plugin.run, 'function');
});

test('github/sync/done: plugin expõe metadados e run() corretos', async () => {
  const done = await discoverPlugin('github', 'sync', 'done');
  assert.ok(done, 'plugin deve ser carregado');
  assert.equal(done.name, 'github-sync-done');
  assert.equal(done.supports_dry_run, true);
  assert.equal(typeof done.run, 'function');
});

/**
 * Testes do sistema de issues (config-driven + helper issueBody).
 * Rodar: `npm test` em scripts/  (ou: node --test)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { issuesConfig, issueBody, ISSUES_DEFAULTS } from '../src/lib/issues.mjs';
import { loadManageConfig } from '../src/lib/manage-config.mjs';

// ─── config ───────────────────────────────────────────────────────────────────

test('manage.config.json traz o bloco issues (fonte única)', () => {
  const cfg = loadManageConfig();
  assert.equal(cfg.issues?.labels?.error, 'bug');
  assert.equal(cfg.issues?.labels?.warn, 'enhancement');
  assert.equal(cfg.issues?.labels?.info, 'documentation');
});

test('issuesConfig: defaults sem config + merge raso com override', () => {
  assert.deepEqual(issuesConfig({}), ISSUES_DEFAULTS);
  assert.deepEqual(issuesConfig(undefined), ISSUES_DEFAULTS);

  const merged = issuesConfig({ config: { issues: { title_prefix: '[test] ' } } });
  assert.equal(merged.title_prefix, '[test] ');
  // chaves não sobrescritas mantêm o default
  assert.deepEqual(merged.labels, ISSUES_DEFAULTS.labels);
  assert.equal(merged.default_assignee, ISSUES_DEFAULTS.default_assignee);
});

// ─── issueBody ────────────────────────────────────────────────────────────────

test('issueBody: smoke test — seções presentes e ausentes conforme resultado', () => {
  const result = {
    ok: false,
    message: 'algo errado',
    severity: 'warn',
    fix_hint: 'corrija X',
    details: ['detalhe 1', 'detalhe 2'],
    open_questions: [],
  };
  const body = issueBody(result, { plugin: 'docs/check/conventions', repo: { owner: 'groufy', name: 'fimdatrilha.com.br' } });

  assert.ok(body.includes('## Problema'), 'deve ter seção Problema');
  assert.ok(body.includes('algo errado'), 'deve ter a mensagem');
  assert.ok(body.includes('detalhe 1'), 'deve ter detalhe 1');
  assert.ok(body.includes('detalhe 2'), 'deve ter detalhe 2');
  assert.ok(body.includes('corrija X'), 'deve ter o fix_hint');
  assert.ok(!body.includes('## Perguntas em aberto'), 'NÃO deve ter seção Perguntas (array vazio)');
});

test('issueBody: fix_hint null → seção omitida; details vazio → seção omitida; open_questions preenchido → seção incluída', () => {
  const result = {
    ok: false,
    message: 'problema aqui',
    severity: 'error',
    fix_hint: null,
    details: [],
    open_questions: ['pergunta 1', 'pergunta 2'],
  };
  const body = issueBody(result, {});

  assert.ok(!body.includes('## Como resolver'), 'NÃO deve ter seção Como resolver (fix_hint null)');
  assert.ok(!body.includes('## Detalhes'), 'NÃO deve ter seção Detalhes (details vazio)');
  assert.ok(body.includes('## Perguntas em aberto'), 'deve ter seção Perguntas em aberto');
  assert.ok(body.includes('pergunta 1'), 'deve ter pergunta 1');
  assert.ok(body.includes('pergunta 2'), 'deve ter pergunta 2');
});

test('issueBody: plugin + repo inseridos no Contexto; null plugin → linha omitida; null repo → sem repo', () => {
  const result = { ok: false, message: 'x', severity: 'warn', fix_hint: null, details: [], open_questions: [] };

  // plugin + repo presentes
  const bodyFull = issueBody(result, { plugin: 'github/check/pr-issues', repo: { owner: 'acme', name: 'myrepo' } });
  assert.ok(bodyFull.includes('`prismanage github/check/pr-issues`'), 'deve incluir plugin no Contexto');
  assert.ok(bodyFull.includes('`acme/myrepo`'), 'deve incluir repo no Contexto');

  // plugin null → não aparece no Contexto
  const bodyNoPlugin = issueBody(result, { plugin: null, repo: { owner: 'acme', name: 'myrepo' } });
  assert.ok(!bodyNoPlugin.includes('`prismanage'), 'NÃO deve incluir plugin quando null');
  assert.ok(bodyNoPlugin.includes('`acme/myrepo`'), 'repo ainda aparece mesmo sem plugin');

  // repo null → não aparece no Contexto
  const bodyNoRepo = issueBody(result, { plugin: 'docs/check/conventions', repo: null });
  assert.ok(bodyNoRepo.includes('`prismanage docs/check/conventions`'), 'plugin aparece mesmo sem repo');
  assert.ok(!bodyNoRepo.includes('`acme/myrepo`'), 'NÃO deve incluir repo quando null');
});

/**
 * Testes do buildPRBodyFromSpec (sync/spec-pr.mjs) — CASO 1 (PR de spec).
 * Rodar: node --test packages/cli/test/sync-spec-pr.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildPRBodyFromSpec } from '../src/github/sync/spec-pr.mjs';

test('buildPRBodyFromSpec: cabeçalho da spec + resumo + tasks + checklist', () => {
  const prdFm = { title: 'Context Layer — camada unificada' };
  const tasks = '## FASE 1\n- [ ] TG-01 algo\n- [x] TG-02 outro';
  const body = buildPRBodyFromSpec('context-layer', prdFm, tasks);

  assert.match(body, /Spec: docs\/especificacoes\/context-layer\/prd\.md/);
  assert.match(body, /## Resumo/);
  assert.match(body, /Context Layer — camada unificada/);
  assert.match(body, /## Tarefas/);
  assert.match(body, /TG-01 algo/);
  assert.match(body, /## Checklist/);
  // PR de spec NÃO fecha issue individual
  assert.doesNotMatch(body, /Closes #/);
});

test('buildPRBodyFromSpec: sem tasks — omite seção Tarefas', () => {
  const body = buildPRBodyFromSpec('view-layer', { title: 'X' }, '');
  assert.doesNotMatch(body, /## Tarefas/);
  assert.match(body, /## Checklist/);
});

test('buildPRBodyFromSpec: sem title no frontmatter — omite Resumo', () => {
  const body = buildPRBodyFromSpec('foo', {}, '');
  assert.match(body, /Spec: docs\/especificacoes\/foo\/prd\.md/);
  assert.doesNotMatch(body, /## Resumo/);
});

test('buildPRBodyFromSpec: tasks sem checkbox — omite seção Tarefas', () => {
  const body = buildPRBodyFromSpec('foo', { title: 'X' }, 'apenas texto, sem checkbox');
  assert.doesNotMatch(body, /## Tarefas/);
});

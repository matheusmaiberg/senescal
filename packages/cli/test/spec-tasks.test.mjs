/**
 * Testes do parser PURO de tasks.md (github/lib/spec-tasks.mjs).
 * Sem fs/gh/config — só string→estrutura, o ponto do desacoplamento.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractTasks, taskTgId, parseTaskDeps } from '../src/github/lib/spec-tasks.mjs';

test('hierárquico: 1 heading ### com checkboxes = 1 tarefa (não 1 por checkbox)', () => {
  const md = [
    '## FASE 1',
    '### TG-01 — Foo · EARS: X-001',
    '- [ ] Test: a',
    '- [ ] Impl: b',
    '- [ ] Review: c',
    '### TG-02 — Bar',
    '- [ ] só uma',
  ].join('\n');
  const tasks = extractTasks(md);
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].title, 'TG-01 — Foo · EARS: X-001');
  assert.match(tasks[0].body, /Test: a/);
  assert.match(tasks[0].body, /Review: c/);
  assert.equal(tasks[1].title, 'TG-02 — Bar');
});

test('hierárquico: checkboxes soltos sob ## (pré-req/DoD) NÃO viram tarefa', () => {
  const md = [
    '## Pré-requisitos',
    '- [ ] fechar D-01',
    '### TG-01 — Foo',
    '- [ ] a',
    '## Definition of Done',
    '- [ ] tudo verde',
  ].join('\n');
  const tasks = extractTasks(md);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].title, 'TG-01 — Foo');
});

test('hierárquico: heading ### SEM checkbox não vira tarefa', () => {
  const md = ['### Contexto (sem checkbox)', 'texto', '### TG-01', '- [ ] a'].join('\n');
  assert.deepEqual(extractTasks(md).map((t) => t.title), ['TG-01']);
});

test('flat (fallback): sem grupos-com-checkbox → 1 checkbox = 1 tarefa', () => {
  const tasks = extractTasks(['- [ ] tarefa um', '- [ ] tarefa dois'].join('\n'));
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].title, 'tarefa um');
  assert.equal(tasks[0].body, '');
});

test('flat: remove sufixo "#..." e ignora checkbox vazio', () => {
  const tasks = extractTasks('- [ ] faz X  # nota\n- [ ]   ');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].title, 'faz X');
});

test('vazio/nullish → []', () => {
  assert.deepEqual(extractTasks(''), []);
  assert.deepEqual(extractTasks(undefined), []);
});

// ─── taskTgId ─────────────────────────────────────────────────────────────────

test('taskTgId: extrai e normaliza o TG do título (zero-pad canônico 2 dígitos)', () => {
  assert.equal(taskTgId('TG-03 — Componente table()'), 'TG-03');
  assert.equal(taskTgId('tg-7 minúsculo'), 'TG-07');
  assert.equal(taskTgId('sem grupo aqui'), null);
  assert.equal(taskTgId(undefined), null);
});

test('taskTgId/parseTaskDeps: TG-7 e TG-07 colapsam na MESMA chave', () => {
  assert.equal(taskTgId('### TG-7 — Foo'), taskTgId('### TG-07 — Foo'));
  assert.deepEqual(parseTaskDeps('Depende de: TG-7'), parseTaskDeps('Depende de: TG-07'));
  assert.deepEqual(parseTaskDeps('Depende de: TG-7'), ['TG-07']);
});

// ─── parseTaskDeps ────────────────────────────────────────────────────────────

test('parseTaskDeps: lê "Depende de: TG-NN" do corpo (únicos, normalizados)', () => {
  const body = ['**Arquivos:** x', 'Depende de: TG-02, TG-04', '- [ ] Impl'].join('\n');
  assert.deepEqual(parseTaskDeps(body), ['TG-02', 'TG-04']);
});

test('parseTaskDeps: tolera prefixo de citação, minúsculas e duplicatas', () => {
  const body = ['> Depende de: tg-01 e TG-01 e tg-02'].join('\n');
  assert.deepEqual(parseTaskDeps(body), ['TG-01', 'TG-02']);
});

test('parseTaskDeps: sem linha de dependência → []', () => {
  assert.deepEqual(parseTaskDeps('- [ ] Impl algo'), []);
  assert.deepEqual(parseTaskDeps(undefined), []);
});

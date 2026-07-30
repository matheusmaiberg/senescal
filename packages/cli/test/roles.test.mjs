/**
 * test/roles.test.mjs — Registro unificado de RoleSpec (lib/roles.mjs, TG-01)
 *
 * Testa: DEFAULT_ROLE_SPECS, resolveRoles, getRoleSpec, allRoles, project.
 * Zero rede — funções puramente determinísticas. `roles.mjs` é camada 0:
 * este teste importa o módulo SEM carregar config (sem loadManageConfig).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as roles from '../src/lib/roles.mjs';
import { ROSTER } from '../src/lib/roster.mjs';
import { ACTORS } from '../src/github/lib/actors.mjs';
import { ROLE_VIEWS } from '../src/lib/context/render.mjs';

const {
  DEFAULT_ROLE_SPECS,
  DEFAULT_VIEW,
  resolveRoles,
  getRoleSpec,
  allRoles,
  project,
} = roles;

const CORE_ROLES = [
  'orquestrador',
  'spec-planner',
  'test-author',
  'implementor',
  'pr-reviewer',
  'quality-gate',
  'analista',
  'humano',
];

// ─── DEFAULT_ROLE_SPECS ────────────────────────────────────────────────────

test('DEFAULT_ROLE_SPECS: cobre exatamente os 8 papéis (analista ativado no TG-01)', () => {
  assert.deepEqual(Object.keys(DEFAULT_ROLE_SPECS).sort(), [...CORE_ROLES].sort());
});

test('DEFAULT_ROLE_SPECS: é imutável (Object.freeze, inclusive por entrada)', () => {
  assert.ok(Object.isFrozen(DEFAULT_ROLE_SPECS));
  for (const role of CORE_ROLES) {
    assert.ok(Object.isFrozen(DEFAULT_ROLE_SPECS[role]), `${role} deveria estar congelado`);
  }
});

test('DEFAULT_ROLE_SPECS: humano não tem color (ausente, não null)', () => {
  assert.ok(!('color' in DEFAULT_ROLE_SPECS.humano));
});

test('DEFAULT_ROLE_SPECS: quality-gate não tem model (ausente, não null)', () => {
  assert.ok(!('model' in DEFAULT_ROLE_SPECS['quality-gate']));
});

test('DEFAULT_ROLE_SPECS: os 7 papéis presentes em ACTORS têm model null explícito (sem pin, pós-#182, test-author/analista ativados no TG-01)', () => {
  for (const role of ['orquestrador', 'spec-planner', 'test-author', 'implementor', 'pr-reviewer', 'analista', 'humano']) {
    assert.equal(DEFAULT_ROLE_SPECS[role].model, null);
  }
});

test('DEFAULT_VIEW: é o view de humano (≡ ROLE_VIEWS.humano de context/render.mjs)', () => {
  assert.equal(DEFAULT_VIEW, DEFAULT_ROLE_SPECS.humano.view);
  assert.deepEqual(DEFAULT_VIEW, { order: ['body', 'journal', 'reviews', 'spec'], tail: {} });
});

// ─── allRoles ───────────────────────────────────────────────────────────────

test('allRoles(): sem cfg devolve as 8 chaves canônicas', () => {
  assert.deepEqual(allRoles().sort(), [...CORE_ROLES].sort());
});

// ─── project ────────────────────────────────────────────────────────────────

test('project(DEFAULT_ROLE_SPECS, [color, claudeAgent, kind]): shape igual ao ROSTER atual', () => {
  const projected = project(DEFAULT_ROLE_SPECS, ['color', 'claudeAgent', 'kind']);
  for (const role of Object.keys(ROSTER)) {
    assert.deepEqual(projected[role], ROSTER[role], `papel "${role}" diverge de ROSTER`);
  }
});

test('project(DEFAULT_ROLE_SPECS, [model]): igual ao ACTORS atual para os papéis presentes em ACTORS', () => {
  const projected = project(DEFAULT_ROLE_SPECS, ['model']);
  for (const role of Object.keys(ACTORS)) {
    assert.deepEqual(projected[role], { model: ACTORS[role] }, `papel "${role}" diverge de ACTORS`);
  }
});

test('project(DEFAULT_ROLE_SPECS, [view]): igual ao ROLE_VIEWS atual para os papéis presentes em ROLE_VIEWS', () => {
  const projected = project(DEFAULT_ROLE_SPECS, ['view']);
  for (const role of Object.keys(ROLE_VIEWS)) {
    assert.deepEqual(projected[role], { view: ROLE_VIEWS[role] }, `papel "${role}" diverge de ROLE_VIEWS`);
  }
});

test('ROLE_VIEWS: contém exatamente as 7 chaves esperadas (test-author/analista ativados no TG-01; sem quality-gate)', () => {
  assert.deepEqual(
    Object.keys(ROLE_VIEWS).sort(),
    ['humano', 'implementor', 'orquestrador', 'pr-reviewer', 'spec-planner', 'test-author', 'analista'].sort(),
  );
  assert.ok(!('quality-gate' in ROLE_VIEWS), 'quality-gate não tem view própria');
});

test('ROLE_VIEWS: view de spec-planner é a view sem corte (order completo, tail vazio)', () => {
  assert.deepEqual(ROLE_VIEWS['spec-planner'], DEFAULT_ROLE_SPECS['spec-planner'].view);
  assert.deepEqual(ROLE_VIEWS['spec-planner'].order, ['body', 'spec', 'journal', 'reviews']);
  assert.deepEqual(ROLE_VIEWS['spec-planner'].tail, {});
});

test('project(): campo ausente no spec não vira chave "undefined" na projeção', () => {
  const projected = project(DEFAULT_ROLE_SPECS, ['color', 'claudeAgent', 'kind', 'model']);
  assert.ok(!('model' in projected['quality-gate']));
  assert.ok(!('color' in projected['humano']));
});

// ─── resolveRoles / getRoleSpec ─────────────────────────────────────────────

test('resolveRoles(): sem cfg devolve DEFAULT_ROLE_SPECS (mesma referência, defaults congelados)', () => {
  assert.equal(resolveRoles(), DEFAULT_ROLE_SPECS);
  assert.equal(resolveRoles(undefined), DEFAULT_ROLE_SPECS);
});

test('resolveRoles(cfg): papel novo do config é adicionado, os 8 defaults são mantidos', () => {
  const cfg = { agents: { roles: { devops: { color: 'teal', claudeAgent: 'devops', kind: 'llm', model: 'sonnet' } } } };
  const resolved = resolveRoles(cfg);

  assert.deepEqual(resolved.devops, { color: 'teal', claudeAgent: 'devops', kind: 'llm', model: 'sonnet' });
  for (const role of CORE_ROLES) {
    assert.deepEqual(resolved[role], DEFAULT_ROLE_SPECS[role]);
  }
  assert.deepEqual(Object.keys(resolved).sort(), [...CORE_ROLES, 'devops'].sort());
});

test('resolveRoles(cfg): override de papel existente faz deep merge por campo (view.tail mescla, não substitui)', () => {
  const cfg = {
    agents: {
      roles: {
        implementor: { color: 'magenta', view: { tail: { journal: 9 } } },
      },
    },
  };
  const resolved = resolveRoles(cfg);

  assert.equal(resolved.implementor.color, 'magenta');
  assert.equal(resolved.implementor.claudeAgent, DEFAULT_ROLE_SPECS.implementor.claudeAgent);
  assert.equal(resolved.implementor.model, DEFAULT_ROLE_SPECS.implementor.model);
  assert.deepEqual(resolved.implementor.view.order, DEFAULT_ROLE_SPECS.implementor.view.order);
  assert.deepEqual(resolved.implementor.view.tail, { reviews: 1, journal: 9 });
});

test('resolveRoles(cfg): memoiza por referência de cfg (mesma instância → mesmo resultado, sem recomputar)', () => {
  const cfg = { agents: { roles: { devops: { color: 'teal', claudeAgent: 'devops', kind: 'llm', model: 'sonnet' } } } };
  assert.equal(resolveRoles(cfg), resolveRoles(cfg));
});

test('resolveRoles(cfg): instâncias diferentes de cfg (mesmo conteúdo) não compartilham cache', () => {
  const cfgA = { agents: { roles: { devops: { color: 'teal', claudeAgent: 'devops', kind: 'llm' } } } };
  const cfgB = { agents: { roles: { devops: { color: 'teal', claudeAgent: 'devops', kind: 'llm' } } } };
  assert.notEqual(resolveRoles(cfgA), resolveRoles(cfgB));
  assert.deepEqual(resolveRoles(cfgA).devops, resolveRoles(cfgB).devops);
});

test('getRoleSpec(role, cfg?): devolve o RoleSpec do papel', () => {
  assert.deepEqual(getRoleSpec('implementor'), DEFAULT_ROLE_SPECS.implementor);
});

test('getRoleSpec(role, cfg?): papel desconhecido devolve undefined', () => {
  assert.equal(getRoleSpec('desconhecido'), undefined);
});

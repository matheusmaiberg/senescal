// Testes de lib/recipe.mjs — interpolateVars, evalCondition, compose, bakeSteps.
// Pure functions + compose com steps mock. Sem dependência do harness (agent/sh).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  interpolateVars,
  evalCondition,
  compose,
  bakeSteps,
  createAgentStep,
  createCliStep,
  createShStep,
} from '../lib/recipe.mjs'

// ── interpolateVars ─────────────────────────────────────────────────────────

test('interpolateVars: string com {{var}} é resolvida contra state', () => {
  const result = interpolateVars({ task: '{{task}}', ctx: '{{context}}' }, { task: 'hello', context: 'world' })
  assert.deepEqual(result, { task: 'hello', ctx: 'world' })
})

test('interpolateVars: função é avaliada com o state', () => {
  const result = interpolateVars({
    summary: (s) => s.execute?.summary || 'fallback',
  }, { execute: { summary: 'done' } })
  assert.deepEqual(result, { summary: 'done' })
})

test('interpolateVars: função com state vazio cai no fallback', () => {
  const result = interpolateVars({
    summary: (s) => s.execute?.summary || 'fallback',
  }, {})
  assert.deepEqual(result, { summary: 'fallback' })
})

test('interpolateVars: valores não-string são passados como-is', () => {
  const result = interpolateVars({ n: 42, b: true, a: [1, 2] }, {})
  assert.deepEqual(result, { n: 42, b: true, a: [1, 2] })
})

test('interpolateVars: string sem {{}} é passada como-is', () => {
  const result = interpolateVars({ label: 'plain text' }, {})
  assert.deepEqual(result, { label: 'plain text' })
})

test('interpolateVars: variável ausente em template vira vazio', () => {
  const result = interpolateVars({ msg: '{{missing}}' }, {})
  assert.deepEqual(result, { msg: '' })
})

// ── evalCondition ────────────────────────────────────────────────────────────

test('evalCondition: função retorna booleano', () => {
  assert.equal(evalCondition((s) => s.ok, { ok: true }), true)
  assert.equal(evalCondition((s) => s.ok, { ok: false }), false)
})

test('evalCondition: string com {{var}} é truthy se non-empty após trim', () => {
  assert.equal(evalCondition('{{name}}', { name: 'Alice' }), true)
  assert.equal(evalCondition('{{name}}', { name: '' }), false)
  assert.equal(evalCondition('{{name}}', { name: '  ' }), false)
})

test('evalCondition: booleano direto', () => {
  assert.equal(evalCondition(true, {}), true)
  assert.equal(evalCondition(false, {}), false)
})

test('evalCondition: null/undefined são falsy', () => {
  assert.equal(evalCondition(null, {}), false)
  assert.equal(evalCondition(undefined, {}), false)
})

// ── compose ──────────────────────────────────────────────────────────────────

test('compose: executa steps em sequência, acumulando state', async () => {
  const steps = [
    { name: 'a', run: async () => ({ ok: true, outputs: { x: 1 } }), vars: {} },
    // Usa função para preservar tipo numérico (interpolação produz string)
    { name: 'b', run: async (v) => ({ ok: true, outputs: { y: v.x + 1 } }), vars: { x: (s) => s.a.x } },
  ]
  const result = await compose('test', steps)({})
  assert.equal(result.ok, true)
  assert.equal(result.finalState.a.x, 1)
  assert.equal(result.finalState.b.y, 2)
  assert.equal(result.history.length, 2)
})

test('compose: aborta em falha de step', async () => {
  const steps = [
    { name: 'a', run: async () => ({ ok: false, outputs: { reason: 'fail' } }), vars: {} },
    { name: 'b', run: async () => ({ ok: true, outputs: {} }), vars: {} },
  ]
  const result = await compose('test', steps)({})
  assert.equal(result.ok, false)
  assert.equal(result.history.length, 1) // b não rodou
})

test('compose: when — step só executa se condição verdadeira', async () => {
  let bCalled = false
  const steps = [
    { name: 'a', run: async () => ({ ok: true, outputs: { skip: false } }), vars: {} },
    { name: 'b', run: async () => { bCalled = true; return { ok: true, outputs: {} } }, vars: {}, when: (s) => s.a.skip },
  ]
  await compose('test', steps)({})
  assert.equal(bCalled, false)
})

test('compose: when true — step executa', async () => {
  let bCalled = false
  const steps = [
    { name: 'a', run: async () => ({ ok: true, outputs: { proceed: true } }), vars: {} },
    { name: 'b', run: async () => { bCalled = true; return { ok: true, outputs: {} } }, vars: {}, when: (s) => s.a.proceed },
  ]
  await compose('test', steps)({})
  assert.equal(bCalled, true)
})

test('compose: skip — step é pulado se condição verdadeira', async () => {
  let bCalled = false
  const steps = [
    { name: 'a', run: async () => ({ ok: true, outputs: { skip: true } }), vars: {} },
    { name: 'b', run: async () => { bCalled = true; return { ok: true, outputs: {} } }, vars: {}, skip: (s) => s.a.skip },
  ]
  await compose('test', steps)({})
  assert.equal(bCalled, false)
})

test('compose: loop com breakOn success', async () => {
  let count = 0
  const steps = [
    {
      name: 'retry',
      run: async () => {
        count++
        return count >= 2 ? { ok: true, outputs: { tries: count } } : { ok: false, outputs: { tries: count } }
      },
      vars: {},
      loop: { max: 5, breakOn: 'success' },
    },
  ]
  const result = await compose('test', steps)({})
  assert.equal(result.ok, true)
  assert.equal(count, 2)
})

test('compose: loop atinge max sem sucesso → falha', async () => {
  const steps = [
    {
      name: 'retry',
      run: async () => ({ ok: false, outputs: { reason: 'nope' } }),
      vars: {},
      loop: { max: 3, breakOn: 'success' },
    },
  ]
  const result = await compose('test', steps)({})
  assert.equal(result.ok, false)
})

test('compose: loop com until function', async () => {
  let count = 0
  const steps = [
    {
      name: 'counter',
      run: async () => { count++; return { ok: true, outputs: { count } } },
      vars: {},
      loop: { max: 10, until: (s) => s.counter.count >= 3 },
    },
  ]
  const result = await compose('test', steps)({})
  assert.equal(result.ok, true)
  assert.equal(result.finalState.counter.count, 3)
})

test('compose: loop sem breakOn/until — roda todas iterações', async () => {
  let count = 0
  const steps = [
    {
      name: 'counter',
      run: async () => { count++; return { ok: true, outputs: { count } } },
      vars: {},
      loop: { max: 3 },
    },
  ]
  const result = await compose('test', steps)({})
  assert.equal(result.ok, true)
  assert.equal(result.finalState.counter.count, 3)
})

test('compose: interpola vars de step com state acumulado', async () => {
  const steps = [
    { name: 'a', run: async () => ({ ok: true, outputs: { branch: 'feat/x' } }), vars: {} },
    {
      name: 'b',
      run: async (v) => ({ ok: true, outputs: { received: v.branchName } }),
      // outputs de step anterior são namespaced (state.a.branch);
      // templates {{}} só resolvem \w+ (flat), então pra acessar campos
      // aninhados usa-se função (padrão real nos recipes).
      vars: { branchName: (s) => s.a?.branch || '' },
    },
  ]
  const result = await compose('test', steps)({})
  assert.equal(result.finalState.b.received, 'feat/x')
})

test('compose: @index disponível dentro de loop', async () => {
  const indices = []
  const steps = [
    {
      name: 'idx',
      run: async (v) => { indices.push(v.i); return { ok: true, outputs: {} } },
      vars: { i: '{{@index}}' },
      loop: { max: 3 },
    },
  ]
  await compose('test', steps)({})
  assert.deepEqual(indices, ['0', '1', '2'])
})

// ── bakeSteps ────────────────────────────────────────────────────────────────

test('bakeSteps: injeta ctx nas factories, retorna steps com run', () => {
  const factory = (ctx) => async (vars) => ({ ok: true, outputs: { agent: ctx.agentName, v: vars.x } })
  const steps = bakeSteps([
    { name: 'test', factory, vars: { x: '{{val}}' } },
  ], { agentName: 'mock' })

  assert.equal(steps.length, 1)
  assert.equal(typeof steps[0].run, 'function')
  assert.equal(steps[0].name, 'test')
})

test('bakeSteps: run baked funciona com compose', async () => {
  const factory = (ctx) => async (vars) => ({ ok: true, outputs: { out: `${ctx.prefix}-${vars.input}` } })
  const steps = bakeSteps([
    { name: 'step1', factory, vars: { input: '{{val}}' } },
  ], { prefix: 'test' })

  const result = await compose('test', steps)({ val: 'hello' })
  assert.equal(result.ok, true)
  assert.equal(result.finalState.step1.out, 'test-hello')
})

// ── createAgentStep ──────────────────────────────────────────────────────────

test('createAgentStep: factory com ctx, run chama agent com prompt e schema', async () => {
  const factory = createAgentStep('executor', { type: 'object' })
  const mockCtx = {
    agent: async (prompt, opts) => ({ branch: 'feat/x', summary: prompt.slice(0, 10) }),
    loadInstruction: async (name, vars) => `prompt for ${name} with ${vars.task}`,
    getInstructionMeta: async () => ({ isolation: 'worktree', agents: 'github-implementor' }),
  }
  const run = factory(mockCtx)
  const result = await run({ task: 'do stuff' })
  assert.equal(result.ok, true)
  assert.equal(result.outputs.branch, 'feat/x')
})

test('createAgentStep: agent retorna null → ok false', async () => {
  const factory = createAgentStep('executor', { type: 'object' })
  const mockCtx = {
    agent: async () => null,
    loadInstruction: async () => 'prompt',
    getInstructionMeta: async () => ({}),
  }
  const run = factory(mockCtx)
  const result = await run({ task: 'do stuff' })
  assert.equal(result.ok, false)
  assert.equal(result.outputs.reason, 'executor_failed')
})

test('createAgentStep: agent retorna {ok:false} → wrapper falha', async () => {
  const factory = createAgentStep('executor', { type: 'object' })
  const mockCtx = {
    agent: async () => ({ ok: false, reason: 'schema_violation' }),
    loadInstruction: async () => 'prompt',
    getInstructionMeta: async () => ({}),
  }
  const run = factory(mockCtx)
  const result = await run({ task: 'do stuff' })
  assert.equal(result.ok, false)
  assert.equal(result.outputs.reason, 'schema_violation')
})

test('createAgentStep: extraOpts como função recebe vars e meta', async () => {
  const factory = createAgentStep('classifier', null, (vars, meta) => ({
    schema: { type: 'object', properties: { roles: { const: meta.roles } } },
    phase: 'Classify',
  }))
  let capturedOpts = null
  const mockCtx = {
    agent: async (_prompt, opts) => { capturedOpts = opts; return { role: 'dev' } },
    loadInstruction: async () => 'prompt',
    getInstructionMeta: async () => ({ roles: ['dev', 'qa'] }),
  }
  const run = factory(mockCtx)
  await run({ label: 'test' })
  assert.equal(capturedOpts.phase, 'Classify')
  assert.deepEqual(capturedOpts.schema.properties.roles.const, ['dev', 'qa'])
})

// ── createCliStep ────────────────────────────────────────────────────────────

test('createCliStep: factory com ctx, run chama runPrismanage com args', async () => {
  const factory = createCliStep((vars) => ['docs', 'make', 'spec', vars.feature])
  const mockCtx = {
    runPrismanage: async (args) => ({ results: [{ ok: true, path: `docs/${args[3]}` }] }),
    firstResult: (p) => p.results?.[0] ?? p,
  }
  const run = factory(mockCtx)
  const result = await run({ feature: 'sync' })
  assert.equal(result.ok, true)
  assert.equal(result.outputs.path, 'docs/sync')
})

test('createCliStep: commandBuilder como objeto com args e parser', async () => {
  const factory = createCliStep((vars) => ({
    args: ['check', 'status'],
    parser: (raw) => ({ status: raw.results[0].data }),
  }))
  const mockCtx = {
    runPrismanage: async () => ({ results: [{ data: 'ok' }] }),
    firstResult: (p) => p.results?.[0] ?? p,
  }
  const run = factory(mockCtx)
  const result = await run({})
  assert.equal(result.ok, true)
  assert.equal(result.outputs.status, 'ok')
})

// ── createShStep ─────────────────────────────────────────────────────────────

test('createShStep: factory com ctx, run chama sh com cmd+args', async () => {
  const factory = createShStep(() => ({ cmd: 'gh', args: ['pr', 'list'] }))
  const mockCtx = {
    sh: async (cmd, args) => JSON.stringify([{ number: 1 }]),
  }
  const run = factory(mockCtx)
  const result = await run({})
  assert.equal(result.ok, true)
  assert.ok(result.outputs.raw.includes('number'))
})

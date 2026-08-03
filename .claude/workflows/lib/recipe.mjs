// Composição declarativa de workflows — fonte única de compose(), factories
// de steps (createAgentStep, createCliStep, createShStep) e helpers de
// interpolação/condição.
//
// Design (ports & adapters):
//   - compose() é o orquestrador declarativo: recebe steps "baked" (prontos),
//     executa em sequência, aborta em falha de gate, suporta loops + skip/when.
//   - As factories (createAgentStep, createCliStep, createShStep) são
//     CURRIED: recebem o ctx do harness e retornam uma factory que recebe
//     vars e devolve run(vars) => { ok, outputs }. O recipe injeta o ctx.
//   - interpolateVars / evalCondition são pure functions (testáveis isoladamente).
//
// Restrição do harness: phase(), log(), agent(), sh(), args são parâmetros
// da função wrapper (não globalThis). Módulos importados NÃO têm acesso a
// essas "globals". Por isso os atômicos usam factory pattern: o recipe cria
// o ctx e passa pras factories.

import { renderTemplate } from './template.mjs'

// ── Interpolação e condições ────────────────────────────────────────────────

/**
 * Interpola strings em um objeto vars usando o state atual.
 * Strings com {{...}} são resolvidas via renderTemplate.
 * Funções são avaliadas com o state.
 * Valores não-string/não-function são passados como-is.
 */
export function interpolateVars(varsTemplate, state) {
  const resolved = {}
  for (const [key, val] of Object.entries(varsTemplate)) {
    if (typeof val === 'function') {
      resolved[key] = val(state)
    } else if (typeof val === 'string' && val.includes('{{')) {
      resolved[key] = renderTemplate(val, state)
    } else {
      resolved[key] = val
    }
  }
  return resolved
}

/**
 * Avalia condição: string com {{var}} (truthy se non-empty após trim),
 * função (recebe state), ou valor booleano direto.
 */
export function evalCondition(cond, state) {
  if (typeof cond === 'function') return !!cond(state)
  if (typeof cond === 'string') return !!renderTemplate(cond, state).trim()
  return Boolean(cond)
}

// ── Factories de steps ──────────────────────────────────────────────────────

/**
 * createAgentStep(instructionName, schema, extraOpts?)
 *
 * Retorna factory: (ctx) => run(vars) => { ok, outputs }
 * ctx = { agent, loadInstruction, getInstructionMeta } (globals do harness)
 *
 * O run:
 *  1. Lê meta da instruction (agents, isolation)
 *  2. Carrega prompt renderizado
 *  3. Chama agent() com schema + opts
 *  4. Retorna { ok: true, outputs: result } ou { ok: false, outputs: { reason } }
 *
 * extraOpts pode ser objeto OU função (vars, meta) => opts — útil quando o
 * schema depende de vars dinâmicas (ex.: classify com rolesJson).
 */
export function createAgentStep(instructionName, schema, extraOpts) {
  return (ctx) => async (vars) => {
    const { agent, loadInstruction, getInstructionMeta } = ctx
    const meta = await getInstructionMeta(instructionName)
    const prompt = await loadInstruction(instructionName, vars)
    const extraResolved = typeof extraOpts === 'function'
      ? extraOpts(vars, meta)
      : (extraOpts || {})
    const opts = {
      schema,
      label: vars.label || instructionName,
      ...(meta.agents ? { agentType: meta.agents } : {}),
      ...(meta.isolation ? { isolation: meta.isolation } : {}),
      ...extraResolved,
    }
    const result = await agent(prompt, opts)
    if (!result || result.ok === false) {
      return { ok: false, outputs: { reason: result?.reason || `${instructionName}_failed` } }
    }
    return { ok: true, outputs: result }
  }
}

/**
 * createCliStep(commandBuilder)
 *
 * commandBuilder: (vars) => string[] | { args: string[], parser?: fn }
 * Retorna factory: (ctx) => run(vars) => { ok, outputs }
 * ctx = { runPrismanage, firstResult }
 *
 * O array retornado é passado como args pro runPrismanage. O parser default
 * é firstResult (extrai results[0] ou o próprio payload). Override via
 * { args, parser } quando o comando tem formato diferente.
 */
export function createCliStep(commandBuilder) {
  return (ctx) => async (vars) => {
    const { runPrismanage, firstResult } = ctx
    const cmd = commandBuilder(vars)
    const cliArgs = Array.isArray(cmd) ? cmd : cmd.args
    const parser = Array.isArray(cmd) ? firstResult : (cmd.parser || firstResult)
    const result = await runPrismanage(cliArgs)
    const data = parser(result)
    return data?.ok !== false
      ? { ok: true, outputs: data || {} }
      : { ok: false, outputs: { reason: 'cli_failed', details: result } }
  }
}

/**
 * createShStep(commandBuilder)
 *
 * commandBuilder: (vars) => { cmd: string, args: string[] }
 * Retorna factory: (ctx) => run(vars) => { ok, true, outputs: { raw } }
 * ctx = { sh }
 *
 * Para comandos shell crus (gh, git) que não passam pelo prismanage.
 */
export function createShStep(commandBuilder) {
  return (ctx) => async (vars) => {
    const { sh } = ctx
    const { cmd, args } = commandBuilder(vars)
    const result = await sh(cmd, args)
    return { ok: true, outputs: { raw: String(result) } }
  }
}

// ── compose() ───────────────────────────────────────────────────────────────

/**
 * compose(name, steps) — orquestrador declarativo.
 *
 * Cada step (após bake com ctx): {
 *   name: string,           // identificador (usado p/ interpolação)
 *   run: (vars) => Promise<{ok, outputs}>,  // já baked com ctx
 *   vars: { key: '{{step.field}}' | value | fn(state) },
 *   when?: string | fn(state),  // executa SÓ se condição verdadeira
 *   skip?: string | fn(state),  // pula SÓ se condição verdadeira
 *   loop?: { max: number, breakOn?: 'success' | 'failure', until?: fn(state) }
 * }
 *
 * Retorna: async (vars) => { ok, history, finalState }
 */
export function compose(name, steps) {
  return async (vars) => {
    const history = []
    let state = { ...vars }

    for (const step of steps) {
      // Skip/when
      if (step.when !== undefined && !evalCondition(step.when, state)) continue
      if (step.skip !== undefined && evalCondition(step.skip, state)) continue

      if (step.loop) {
        let loopOk = false
        for (let i = 0; i < step.loop.max; i++) {
          const resolvedVars = interpolateVars(step.vars, { ...state, '@index': i })
          // @index não é resolvido pelo renderTemplate (\w+ não casa @),
          // então substituímos manualmente nas strings resultantes
          for (const [key, val] of Object.entries(resolvedVars)) {
            if (typeof val === 'string' && val.includes('{{@index}}')) {
              resolvedVars[key] = val.replace(/\{\{@index\}\}/g, String(i))
            }
          }
          const result = await step.run(resolvedVars)
          history.push({ step: step.name, iteration: i, ok: result.ok, outputs: result.outputs })
          state[step.name] = result.outputs
          if (step.loop.until && step.loop.until(state)) { loopOk = true; break }
          if (result.ok && step.loop.breakOn === 'success') { loopOk = true; break }
          if (!result.ok && step.loop.breakOn === 'failure') break
          if (result.ok) loopOk = true
        }
        if (!loopOk && step.loop.breakOn === 'success') {
          return { ok: false, history, finalState: state }
        }
      } else {
        const resolvedVars = interpolateVars(step.vars, state)
        const result = await step.run(resolvedVars)
        history.push({ step: step.name, ok: result.ok, outputs: result.outputs })
        if (!result.ok) return { ok: false, history, finalState: state }
        state[step.name] = result.outputs
      }
    }

    return { ok: true, history, finalState: state }
  }
}

/**
 * bakeSteps(stepDefs, ctx) — injeta ctx nas factories, retorna steps prontos pra compose.
 *
 * Cada step na entrada tem `factory` (a factory function do atômico) + `vars`/`when`/etc.
 * Na saída, `factory(ctx)` vira `run(vars)`.
 */
export function bakeSteps(stepDefs, ctx) {
  return stepDefs.map(({ factory, ...rest }) => ({
    ...rest,
    run: factory(ctx),
  }))
}

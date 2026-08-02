// Recipe: plan-milestone
//
// Planeja uma fase completa: milestone da spec (determinístico) → issues-playbook
// (agente padrão, escalando ao spec-planner se a verificação reprovar) → verificação
// de cobertura (determinística).
//
// Desacoplamento em 3 camadas independentes:
//   1. GERAÇÃO é agent step (generate-milestone.md) — nenhuma criatividade.
//   2. PLANEJAMENTO é o único passo criativo. POR PADRÃO roda num agente
//      genérico (sem agentType) — economiza chamada de subagente. ESCALA para
//      spec-planner quando a Verify reprova (sinal OBJETIVO) ou force_spec_planner.
//   3. VERIFICAÇÃO é agent step (verify-plan.md) — CLI deps/ears/playbook/queue
//      por baixo; também funciona como GATE de escalonamento do passo 2.

import { compose, bakeSteps } from '../lib/recipe.mjs'
import generateFactory from '../atomic/generate.mjs'
import planFactory from '../atomic/plan.mjs'
import replanFactory from '../atomic/replan.mjs'
import verifyFactory from '../atomic/verify.mjs'
import { PLAN_SCHEMA } from '../lib/schemas.mjs'

export const meta = {
  name: 'plan-milestone',
  description: 'Planeja uma fase completa: milestone da spec (determinístico) → issues-playbook (agente padrão, escalando ao spec-planner se a verificação reprovar) → verificação de cobertura (determinística)',
  phases: [
    { title: 'Generate', detail: 'milestone-from-spec via CLI (parsing puro, zero IA)' },
    { title: 'Plan', detail: 'agente padrão escreve as issues-playbook; escala ao spec-planner só se a Verify reprovar (ou force_spec_planner)' },
    { title: 'Verify', detail: 'gates determinísticos: deps nativas + ears + playbook + queue' },
  ],
}

// args = { feature: string, fase: number, force_spec_planner?: boolean }
const feature = args?.feature
const fase = args?.fase
const forceSpecPlanner = args?.force_spec_planner === true

if (!feature || fase == null) throw new Error('args.feature e args.fase são obrigatórios')

const ctx = {
  agent,
  loadInstruction,
  getInstructionMeta,
  runPrismanage,
  firstResult,
}

// ── Phase 1: Generate (determinístico) ──────────────────────────────────────

phase('Generate')
log(`Gerando milestone da spec ${feature}/f${fase}…`)

const genSteps = bakeSteps([
  {
    name: 'generate',
    factory: generateFactory,
    vars: { feature, fase: String(fase) },
  },
], ctx)

const genResult = await compose('generate', genSteps)({ feature, fase: String(fase) })
if (!genResult.ok) return { status: 'failed', reason: 'generate_failed' }

const gen = genResult.finalState.generate
log(`Milestone #${gen.milestone_number}: ${gen.title}`)

// ── Phase 2: Plan (padrão: agente genérico; escalona pro spec-planner em
// falha objetiva da Verify, ou se force_spec_planner) ────────────────────────

phase('Plan')
log(forceSpecPlanner ? 'spec-planner escrevendo as issues-playbook (escalado por force_spec_planner)…' : 'Escrevendo as issues-playbook (agente padrão)…')

const planSteps = bakeSteps([
  {
    name: 'plan',
    factory: planFactory,
    vars: {
      feature,
      fase: String(fase),
      milestoneNumber: String(gen.milestone_number),
      milestoneTitle: gen.title,
      forceSpecPlanner: forceSpecPlanner,
    },
  },
], ctx)

const planResult = await compose('plan', planSteps)({
  feature,
  fase: String(fase),
  milestoneNumber: String(gen.milestone_number),
  milestoneTitle: gen.title,
  forceSpecPlanner,
})
if (!planResult.ok) return { status: 'failed', reason: 'plan_failed', milestone_number: gen.milestone_number }

let plan = planResult.finalState.plan
log(`Planejado: guarda-chuva #${plan.umbrella_issue} + ${plan.issues.length} sub-issue(s)`)

// ── Phase 3: Verify (determinístico — audita o trabalho do passo 2; também
// funciona como o GATE de escalonamento ao spec-planner) ─────────────────────

async function verifyPlan(p) {
  phase('Verify')
  log('Verificando cobertura e executabilidade…')

  const steps = bakeSteps([
    {
      name: 'verify',
      factory: verifyFactory,
      vars: {
        milestoneNumber: String(gen.milestone_number),
        issuesList: p.issues.join(', '),
      },
    },
  ], ctx)

  const result = await compose('verify', steps)({
    milestoneNumber: String(gen.milestone_number),
    issuesList: p.issues.join(', '),
  })
  return result.ok ? result.finalState.verify : null
}

let verify = await verifyPlan(plan)
let ok = !!(verify?.ears_ok && verify?.playbook_ok && verify?.queue_ready)
let escalated = forceSpecPlanner

// Escalonamento automático (só roda se a 1ª tentativa NÃO já era o spec-planner):
// a Verify reprovando é um sinal OBJETIVO de ambiguidade/complexidade.
if (!ok && !escalated) {
  escalated = true
  phase('Plan')
  log(`Verificação reprovou: ${(verify?.problems ?? []).join(' · ')} — escalando ao spec-planner para corrigir…`)

  const replanSteps = bakeSteps([
    {
      name: 'replan',
      factory: replanFactory,
      vars: {
        feature,
        fase: String(fase),
        milestoneNumber: String(gen.milestone_number),
        problems: (verify?.problems ?? []).join('\n'),
        umbrellaIssue: String(plan.umbrella_issue),
        issuesList: plan.issues.join(', '),
      },
    },
  ], ctx)

  const replanResult = await compose('replan', replanSteps)({
    feature,
    fase: String(fase),
    milestoneNumber: String(gen.milestone_number),
    problems: (verify?.problems ?? []).join('\n'),
    umbrellaIssue: String(plan.umbrella_issue),
    issuesList: plan.issues.join(', '),
  })

  if (replanResult.ok) {
    plan = replanResult.finalState.replan
    log(`Corrigido pelo spec-planner: guarda-chuva #${plan.umbrella_issue} + ${plan.issues.length} sub-issue(s)`)
    verify = await verifyPlan(plan)
    ok = !!(verify?.ears_ok && verify?.playbook_ok && verify?.queue_ready)
  }
}

log(ok ? 'Fase planejada e verificada ✓' : `Verificação reprovou: ${(verify?.problems ?? []).join(' · ')}`)

return {
  status: ok ? 'done' : 'needs_replan',
  milestone_number: gen.milestone_number,
  umbrella_issue: plan.umbrella_issue,
  issues: plan.issues,
  notes: plan.notes,
  escalated_to_spec_planner: escalated,
  verify,
  next_steps: ok
    ? `Implementar: Workflow({ name: 'implement-milestone', args: { milestone_number: ${gen.milestone_number} } })`
    : escalated
      ? 'Reprovado mesmo após o spec-planner corrigir — intervenção humana necessária'
      : 'Devolver os problemas ao spec-planner (re-rodar só a fase Plan)',
}

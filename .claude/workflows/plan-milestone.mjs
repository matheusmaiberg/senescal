// Schemas e prompts vêm da lib compartilhada (fonte única — milestone #29).
// Nada de schema/prompt inline neste workflow.
import { GEN_SCHEMA, PLAN_SCHEMA, VERIFY_SCHEMA } from './lib/schemas.mjs'
import { loadInstruction, getInstructionMeta } from './lib/instructions.mjs'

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
//
// Desacoplamento em 3 camadas independentes:
//   1. GERAÇÃO é CLI puro (milestone-from-spec) — nenhuma criatividade.
//   2. PLANEJAMENTO é o único passo criativo. POR PADRÃO roda num agente
//      genérico (sem agentType) com as MESMAS instruções de formato/arquitetura
//      que o spec-planner impõe — economiza uma chamada de subagente dedicado
//      no caso comum (política generalizada da decisão local em
//      packages/cli/docs/desacoplamento-pragmatico.md §4: "orquestrador
//      escreve o playbook direto"). ESCALA para `agentType: 'spec-planner'`
//      quando: (a) a Verify (passo 3, determinística) reprova a 1ª tentativa —
//      sinal OBJETIVO de ambiguidade/complexidade, não uma heurística
//      adivinhada ANTES de planejar (não dá pra "contar sub-issues" antes de
//      elas existirem); ou (b) o chamador já sabe que é complexo e passa
//      `force_spec_planner: true`. Na escalação, o spec-planner CORRIGE as
//      issues existentes via `sync update-desc` — não recria (evitaria
//      duplicar issues no board).
//   3. VERIFICAÇÃO é CLI puro (deps/ears/playbook/queue) — nenhum julgamento;
//      também funciona como o GATE de escalonamento do passo 2.
// A fase 2 pode falhar/ser refeita sem re-rodar 1; a 3 audita qualquer estado.

const feature = args?.feature
const fase = args?.fase
const forceSpecPlanner = args?.force_spec_planner === true

if (!feature || fase == null) throw new Error('args.feature e args.fase são obrigatórios')

// GEN_SCHEMA, PLAN_SCHEMA e VERIFY_SCHEMA: importados de ./lib/schemas.mjs (fonte única).

// ── Phase 1: Generate (determinístico) ───────────────────────────────────────

phase('Generate')
log(`Gerando milestone da spec ${feature}/f${fase}…`)

const gen = await agent(
  await loadInstruction('generate-milestone', { feature, fase }),
  { schema: GEN_SCHEMA, label: 'generate', phase: 'Generate' },
)

if (!gen) return { status: 'failed', reason: 'generate_failed' }
log(`Milestone #${gen.milestone_number}: ${gen.title}`)

// ── Phase 2: Plan (padrão: agente genérico; escalona pro spec-planner em
// falha objetiva da Verify, ou se force_spec_planner) ────────────────────────

phase('Plan')
log(forceSpecPlanner ? 'spec-planner escrevendo as issues-playbook (escalado por force_spec_planner)…' : 'Escrevendo as issues-playbook (agente padrão)…')

const createPrompt = await loadInstruction('planner', {
  feature,
  fase,
  milestoneNumber: gen.milestone_number,
  milestoneTitle: gen.title,
})
const plannerMeta = await getInstructionMeta('planner')

let plan = await agent(
  createPrompt,
  forceSpecPlanner
    ? { agentType: plannerMeta.agents, schema: PLAN_SCHEMA, label: 'plan', phase: 'Plan' }
    : { schema: PLAN_SCHEMA, label: 'plan', phase: 'Plan' },
)

if (!plan) return { status: 'failed', reason: 'plan_failed', milestone_number: gen.milestone_number }
log(`Planejado: guarda-chuva #${plan.umbrella_issue} + ${plan.issues.length} sub-issue(s)`)

// ── Phase 3: Verify (determinístico — audita o trabalho do passo 2; também
// funciona como o GATE de escalonamento ao spec-planner) ─────────────────────

async function verifyPlan(p) {
  phase('Verify')
  log('Verificando cobertura e executabilidade…')
  return agent(
    await loadInstruction('verify-plan', {
      milestoneNumber: gen.milestone_number,
      issuesList: p.issues.join(', '),
    }),
    { schema: VERIFY_SCHEMA, label: 'verify', phase: 'Verify' },
  )
}

let verify = await verifyPlan(plan)
let ok = !!(verify?.ears_ok && verify?.playbook_ok && verify?.queue_ready)
let escalated = forceSpecPlanner

// Escalonamento automático (só roda se a 1ª tentativa NÃO já era o spec-planner):
// a Verify reprovando é um sinal OBJETIVO de ambiguidade/complexidade — não uma
// heurística adivinhada antes de planejar. O spec-planner CORRIGE as issues
// existentes (não recria — evita duplicar issues no board).
if (!ok && !escalated) {
  escalated = true
  phase('Plan')
  log(`Verificação reprovou: ${(verify?.problems ?? []).join(' · ')} — escalando ao spec-planner para corrigir…`)

  const fixPrompt = await loadInstruction('issue-replanner', {
    feature,
    fase,
    milestoneNumber: gen.milestone_number,
    problems: (verify?.problems ?? []).join('\n'),
    umbrellaIssue: plan.umbrella_issue,
    issuesList: plan.issues.join(', '),
  })

  const replannerMeta = await getInstructionMeta('issue-replanner')
  const fixed = await agent(fixPrompt, { agentType: replannerMeta.agents, schema: PLAN_SCHEMA, label: 'plan-escalated', phase: 'Plan' })
  if (fixed) {
    plan = fixed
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
  // PLAN_SCHEMA sempre pede `notes` (o agente gera este campo), mas antes
  // ninguém o lia no retorno — descartado após gerado. Sem custo extra a
  // surfaçar (já foi produzido); pode carregar rationale útil pra quem lê o
  // resultado (ex.: por que uma sub-issue ficou fora da ordem esperada).
  notes: plan.notes,
  escalated_to_spec_planner: escalated,
  verify,
  next_steps: ok
    ? `Implementar: Workflow({ name: 'implement-milestone-issues', args: { milestone_number: ${gen.milestone_number} } })`
    : escalated
      ? 'Reprovado mesmo após o spec-planner corrigir — intervenção humana necessária'
      : 'Devolver os problemas ao spec-planner (re-rodar só a fase Plan)',
}

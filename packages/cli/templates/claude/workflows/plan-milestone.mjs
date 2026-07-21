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

const GEN_SCHEMA = {
  type: 'object',
  required: ['milestone_number', 'title'],
  properties: {
    milestone_number: { type: 'number' },
    title: { type: 'string' },
  },
}

const PLAN_SCHEMA = {
  type: 'object',
  required: ['umbrella_issue', 'issues'],
  properties: {
    umbrella_issue: { type: 'number' },
    issues: { type: 'array', items: { type: 'number' } },
    notes: { type: 'string' },
  },
}

const VERIFY_SCHEMA = {
  type: 'object',
  required: ['ears_ok', 'playbook_ok', 'queue_ready'],
  properties: {
    ears_ok: { type: 'boolean' },
    playbook_ok: { type: 'boolean' },
    queue_ready: { type: 'boolean' },
    problems: { type: 'array', items: { type: 'string' } },
  },
}

// ── Phase 1: Generate (determinístico) ───────────────────────────────────────

phase('Generate')
log(`Gerando milestone da spec ${feature}/f${fase}…`)

const gen = await agent(
  `Você é um executor de comandos — NÃO decida nada. Execute e retorne.

1. prismanage github make milestone-from-spec ${feature} --fase ${fase} --create --json
   (se o milestone da fase JÁ existir com o título "${feature}/f${fase} — …", use
    --update <numero> em vez de --create; descubra com: prismanage github check milestones)
2. Retorne { milestone_number, title } de results[0].`,
  { schema: GEN_SCHEMA, label: 'generate', phase: 'Generate' },
)

if (!gen) return { status: 'failed', reason: 'generate_failed' }
log(`Milestone #${gen.milestone_number}: ${gen.title}`)

// ── Phase 2: Plan (padrão: agente genérico; escalona pro spec-planner em
// falha objetiva da Verify, ou se force_spec_planner) ────────────────────────

phase('Plan')
log(forceSpecPlanner ? 'spec-planner escrevendo as issues-playbook (escalado por force_spec_planner)…' : 'Escrevendo as issues-playbook (agente padrão)…')

const createPrompt = `Planeje a fase ${fase} da spec "${feature}" no milestone #${gen.milestone_number} ("${gen.title}").

Formato obrigatório de issue-playbook (toda issue que você criar tem EXATAMENTE estas seções):

> **Playbook de implementação** — executor: \`github-implementor\` · revisão: \`pr-reviewer\`. Ambiguidade ⇒ PARE e comente na issue.
> Depende de: #N · Bloqueia: #M
> EARS: <IDs cobertos, ex.: PMS-010, PMS-014>

## Objetivo            ← 1-2 frases
## Estado atual (já parseado)   ← fatos REAIS extraídos por você dos arquivos (paths, assinaturas, trechos)
## Especificação       ← DDL/interfaces/assinaturas COMPLETAS, com código literal
## Arquivos            ← Criar / Alterar / NÃO tocar
## Critérios de aceite ← comandos verificáveis (tsc --noEmit, testes, prisma validate)
## Perguntas bloqueantes ← "se X, PARE e comente" — mate a improvisação antes dela nascer
## Gates               ← bloco \`\`\`gates com um comando READ-ONLY por linha

Princípios de arquitetura obrigatórios (mesmo em issue pequena): ports & adapters,
factory/registry, ISP (capacidades segregadas), DRY absoluto, data layer isolada.

Roteiro:
1. PARSE REAL: leia docs/especificacoes/${feature}/ (tasks.md da fase ${fase}, ears.md, prd.md)
   e os arquivos de código que a fase toca (Read/Grep — nunca de memória).
2. Crie a issue GUARDA-CHUVA da fase (tabela de ordem de execução + playbook de orquestração):
   prismanage github make issue --title "[${feature}][f${fase}] <título>" --milestone ${gen.milestone_number} --body "..."
3. Para cada task group da fase, crie a sub-issue playbook (formato acima, linha
   "Depende de: #N" e "EARS: <IDs>"):
   prismanage github make issue --title "..." --milestone ${gen.milestone_number} --body "..."
4. Vincule: prismanage github sync subtasks <guarda-chuva> --link <n> (cada uma)
5. Materialize dependências: prismanage github sync deps --milestone ${gen.milestone_number}
6. Marque a primeira como pronta: prismanage github sync state <n> ready

Retorne { umbrella_issue, issues: [números na ordem], notes }.`

let plan = await agent(
  createPrompt,
  forceSpecPlanner
    ? { agentType: 'spec-planner', schema: PLAN_SCHEMA, label: 'plan', phase: 'Plan' }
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
    `Você é um executor de comandos — NÃO decida nada. Execute e reporte fielmente.

1. prismanage github check ears --milestone ${gen.milestone_number}
2. Para cada issue em [${p.issues.join(', ')}]: prismanage github check playbook <n>
3. prismanage github check queue --milestone ${gen.milestone_number}

Retorne { ears_ok, playbook_ok (todas passaram), queue_ready (existe issue READY), problems: [mensagens de falha verbatim] }.`,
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

  const fixPrompt = `A 1ª tentativa (agente padrão) de planejar a fase ${fase} da spec "${feature}" (milestone #${gen.milestone_number}) reprovou na verificação determinística com estes problemas:
${(verify?.problems ?? []).join('\n')}

Issues já criadas — NÃO crie novas, CORRIJA o body das que falharem (mantendo
o formato obrigatório de issue-playbook e os princípios de arquitetura do seu
system prompt):
  guarda-chuva: #${plan.umbrella_issue}
  sub-issues: ${plan.issues.join(', ')}

Use \`prismanage github sync update-desc --title "<substring do título>" --body-file <arquivo>\`
para reescrever o body de cada issue corrigida. Só feche e recrie uma issue
específica se ela estiver estruturalmente incorrigível — prefira sempre corrigir.
Depois de corrigir, garanta as dependências: prismanage github sync deps --milestone ${gen.milestone_number}

Retorne { umbrella_issue: ${plan.umbrella_issue}, issues: [${plan.issues.join(', ')}], notes }.`

  const fixed = await agent(fixPrompt, { agentType: 'spec-planner', schema: PLAN_SCHEMA, label: 'plan-escalated', phase: 'Plan' })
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

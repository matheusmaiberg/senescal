export const meta = {
  name: 'plan-milestone',
  description: 'Planeja uma fase completa: milestone da spec (determinístico) → issues-playbook (fable) → verificação de cobertura (determinística)',
  phases: [
    { title: 'Generate', detail: 'milestone-from-spec via CLI (parsing puro, zero IA)', model: 'sonnet' },
    { title: 'Plan', detail: 'spec-planner (fable) escreve as issues-playbook da fase', model: 'fable' },
    { title: 'Verify', detail: 'gates determinísticos: deps nativas + ears + playbook + queue', model: 'sonnet' },
  ],
}

// args = { feature: string, fase: number }
//
// Desacoplamento em 3 camadas independentes:
//   1. GERAÇÃO é CLI puro (milestone-from-spec) — nenhuma criatividade.
//   2. PLANEJAMENTO é o único passo criativo — fable, com formato validável.
//   3. VERIFICAÇÃO é CLI puro (deps/ears/playbook/queue) — nenhum julgamento.
// A fase 2 pode falhar/ser refeita sem re-rodar 1; a 3 audita qualquer estado.

const feature = args?.feature
const fase = args?.fase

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
  { schema: GEN_SCHEMA, label: 'generate', phase: 'Generate', model: 'sonnet' },
)

if (!gen) return { status: 'failed', reason: 'generate_failed' }
log(`Milestone #${gen.milestone_number}: ${gen.title}`)

// ── Phase 2: Plan (fable — único passo criativo) ─────────────────────────────

phase('Plan')
log('spec-planner (fable) escrevendo as issues-playbook…')

const plan = await agent(
  `Planeje a fase ${fase} da spec "${feature}" no milestone #${gen.milestone_number} ("${gen.title}").

Siga o seu system prompt (formato playbook obrigatório, princípios de arquitetura).
Roteiro:
1. PARSE REAL: leia docs/especificacoes/${feature}/ (tasks.md da fase ${fase}, ears.md, prd.md)
   e os arquivos de código que a fase toca (Read/Grep — nunca de memória).
2. Crie a issue GUARDA-CHUVA da fase (tabela de ordem de execução + playbook de orquestração):
   prismanage github make issue --title "[${feature}][f${fase}] <título>" --milestone ${gen.milestone_number} --body "..."
3. Para cada task group da fase, crie a sub-issue playbook (Estado atual parseado,
   Especificação literal, Arquivos, Critérios de aceite, Perguntas bloqueantes, bloco \`\`\`gates,
   linha "Depende de: #N" e "EARS: <IDs>"):
   prismanage github make issue --title "..." --milestone ${gen.milestone_number} --body "..."
4. Vincule: prismanage github sync subtasks <guarda-chuva> --link <n> (cada uma)
5. Materialize dependências: prismanage github sync deps --milestone ${gen.milestone_number}
6. Marque a primeira como pronta: prismanage github sync state <n> ready

Retorne { umbrella_issue, issues: [números na ordem], notes }.`,
  { agentType: 'spec-planner', model: 'fable', schema: PLAN_SCHEMA, label: 'plan', phase: 'Plan' },
)

if (!plan) return { status: 'failed', reason: 'plan_failed', milestone_number: gen.milestone_number }
log(`Planejado: guarda-chuva #${plan.umbrella_issue} + ${plan.issues.length} sub-issue(s)`)

// ── Phase 3: Verify (determinístico — audita o trabalho do fable) ────────────

phase('Verify')
log('Verificando cobertura e executabilidade…')

const verify = await agent(
  `Você é um executor de comandos — NÃO decida nada. Execute e reporte fielmente.

1. prismanage github check ears --milestone ${gen.milestone_number}
2. Para cada issue em [${plan.issues.join(', ')}]: prismanage github check playbook <n>
3. prismanage github check queue --milestone ${gen.milestone_number}

Retorne { ears_ok, playbook_ok (todas passaram), queue_ready (existe issue READY), problems: [mensagens de falha verbatim] }.`,
  { schema: VERIFY_SCHEMA, label: 'verify', phase: 'Verify', model: 'sonnet' },
)

const ok = !!(verify?.ears_ok && verify?.playbook_ok && verify?.queue_ready)
log(ok ? 'Fase planejada e verificada ✓' : `Verificação reprovou: ${(verify?.problems ?? []).join(' · ')}`)

return {
  status: ok ? 'done' : 'needs_replan',
  milestone_number: gen.milestone_number,
  umbrella_issue: plan.umbrella_issue,
  issues: plan.issues,
  verify,
  next_steps: ok
    ? `Implementar: Workflow({ name: 'implement-milestone-issues', args: { milestone_number: ${gen.milestone_number} } })`
    : 'Devolver os problemas ao spec-planner (re-rodar só a fase Plan)',
}

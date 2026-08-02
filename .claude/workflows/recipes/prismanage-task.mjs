// Recipe: prismanage-task
//
// Orquestra o ciclo completo de uma issue usando prismanage: start → implement
// → push → pr → review → done. NÃO usa compose — tem muita lógica condicional
// + sync ops entre agents. Os atômicos são chamados diretamente (factory(ctx)(vars)).
//
// MODELO DE ISOLAMENTO: este workflow usa a via GitHub (github sync start faz
// checkout da branch no working dir PRINCIPAL) — pensada para UMA sessão por dir.
// Para trabalho PARALELO/multi-agente, prefira o workflow `agent-task` (executor
// em worktree isolada) ou rode `prismanage agent sync start <issue>` antes.

import classifyFactory from '../atomic/classify.mjs'
import implementFactory from '../atomic/implement.mjs'
import reviewPublishFactory from '../atomic/review-publish.mjs'
import { runPrismanage } from '../lib/cli.mjs'
import { firstResult, readIssueNumber, readBranch, readPrNumber } from '../lib/parsers.mjs'

export const meta = {
  name: 'prismanage-task',
  description: 'Orquestra o ciclo completo de uma issue usando prismanage: start → implement → push → pr → review → done',
  phases: [
    { title: 'Start', detail: 'Inicia issue e branch via prismanage github sync start' },
    { title: 'Classify', detail: 'Escolhe o papel de implementor (roster) — no-op se só houver o papel legado único' },
    { title: 'Implement', detail: 'Agente implementador codifica e commita na branch' },
    { title: 'Push', detail: 'Push seguro via prismanage github sync push' },
    { title: 'PR', detail: 'Abre PR via prismanage github sync pr' },
    { title: 'Review', detail: 'Revisor valida e retorna verdict' },
    { title: 'Done', detail: 'Merge via prismanage github sync done (com confirmação humana)' },
  ],
}

// args = { task: string, context?: string, draft_title?: string, issue_number?: number, dry_run?: boolean }
const task = args?.task || ''
const context = args?.context || ''
const draftTitle = args?.draft_title || ''
const dryRun = args?.dry_run === true

if (!task && !draftTitle) {
  throw new Error('args.task ou args.draft_title é obrigatório')
}

const ctx = { agent, loadInstruction, getInstructionMeta, runPrismanage, firstResult }

// ── Phase 1: Start ───────────────────────────────────────────────────────────

phase('Start')
log('Iniciando task via prismanage...')

let issueNumber = null
let branch = null
let issueTitle = ''

if (draftTitle) {
  const startResult = await runPrismanage(['github', 'sync', 'start', draftTitle], { dryRun })
  const startData = firstResult(startResult)

  if (!startData?.ok) {
    return { status: 'failed', reason: 'start_failed', details: startResult }
  }

  issueNumber = readIssueNumber(startData)
  branch = readBranch(startData)
  issueTitle = draftTitle

  if (!issueNumber || !branch) {
    return {
      status: 'failed',
      reason: 'start_parse_failed',
      message: `Não foi possível extrair issue/branch do retorno do start: ${startData.message}`,
      details: startData.details,
    }
  }
} else {
  issueNumber = args?.issue_number
  branch = args?.branch
  issueTitle = task

  if (!issueNumber || !branch) {
    return {
      status: 'failed',
      reason: 'missing_args',
      message: 'Sem draft_title, é obrigatório passar issue_number e branch',
    }
  }
}

log(`Issue #${issueNumber} — branch: ${branch}`)

if (dryRun) {
  log('[dry-run] Nenhuma ação destrutiva será executada além do start')
}

// ── Phase 1.5: Classify ──────────────────────────────────────────────────────
//
// Descobre DINAMICAMENTE quais papéis de implementor existem via
// `agent check roster --role-group implementor` — sem hardcodar quantidade
// nem nomes aqui. Sem agents.personas configurado (ou com só 1 papel), roster
// retorna 0/1 item: cai no papel legado único, ZERO chamada extra de agent().

phase('Classify')

let implementorRole = 'implementor' // fallback legado
let personaPreamble = 'Você é o github-implementor.'

const rosterResult = await runPrismanage(['agent', 'check', 'roster', '--role-group', 'implementor'], { dryRun })
const implementorRoles = firstResult(rosterResult)?.roster ?? []

if (implementorRoles.length === 1) {
  implementorRole = implementorRoles[0].role
} else if (implementorRoles.length > 1) {
  log(`Classificando issue entre ${implementorRoles.length} papéis de implementor...`)
  const classifyStep = classifyFactory(ctx)
  const classResult = await classifyStep({
    rolesList: implementorRoles.map(r => r.role).join(', '),
    rolesJson: JSON.stringify(implementorRoles),
    issueTitle,
    context,
  })
  implementorRole = classResult.outputs?.role ?? implementorRoles[0].role
}

log(`Papel de implementor: ${implementorRole}`)

const personaResult = await runPrismanage(['agent', 'check', 'persona', implementorRole], { dryRun })
const personaData = firstResult(personaResult)
const claudeAgentType = personaData?.claude_agent || 'github-implementor'

if (personaData?.has_persona) {
  const persona = personaData.persona
  const identity = persona.email
    ? `git -c user.name="${persona.name}" -c user.email="${persona.email}"`
    : `git -c user.name="${persona.name}"`
  personaPreamble = `Você é ${persona.name}${persona.title ? `, ${persona.title}` : ''}.${persona.voice ? ` Voz: ${persona.voice}.` : ''}
Ao commitar, identifique-se como esta persona (sem tocar a config global do git):
  ${identity} commit -m "tipo(escopo): descrição breve"`
}

// ── Phase 2: Implement ───────────────────────────────────────────────────────

phase('Implement')
log(`Delegando implementação para ${implementorRole}...`)

const implStep = implementFactory(ctx)
const implResult = await implStep({
  task,
  context,
  issueNumber: String(issueNumber),
  branch,
  personaPreamble,
  agentType: claudeAgentType,
})

if (!implResult.ok) {
  return { status: 'failed', reason: 'implement_failed', issue_number: issueNumber, branch, details: implResult.outputs }
}

const impl = implResult.outputs

log(`Implementação concluída — ${impl.commits.length} commit(s)`)
log(`Arquivos: ${impl.files_changed.join(', ')}`)

// Estado do pipeline anda junto com o trabalho
const stateResult = await runPrismanage([
  'github', 'sync', 'state', String(issueNumber), 'review',
  '--note', `implementação concluída — ${impl.commits.length} commit(s)`,
  '--actor', 'implementor',
], { dryRun })
if (!firstResult(stateResult)?.ok) {
  log(`AVISO: não foi possível marcar pipeline:review na #${issueNumber} (best-effort, prosseguindo)`)
}

// ── Phase 3: Push ────────────────────────────────────────────────────────────

phase('Push')
log('Push via prismanage...')

const pushResult = await runPrismanage(['github', 'sync', 'push'], { dryRun })
const pushData = firstResult(pushResult)

if (!pushData?.ok) {
  return { status: 'failed', reason: 'push_failed', issue_number: issueNumber, branch, details: pushResult }
}

log('Push ok')

// ── Phase 4: PR ──────────────────────────────────────────────────────────────

phase('PR')
log('Abrindo PR via prismanage...')

const prResult = await runPrismanage(['github', 'sync', 'pr', issueTitle], { dryRun })
const prData = firstResult(prResult)

if (!prData?.ok) {
  return { status: 'failed', reason: 'pr_failed', issue_number: issueNumber, branch, details: prResult }
}

const prNumber = readPrNumber(prData)
if (!prNumber) {
  return { status: 'failed', reason: 'pr_number_not_found', issue_number: issueNumber, branch, details: prResult }
}

log(`PR #${prNumber} aberto`)

// ── Phase 5: Review ──────────────────────────────────────────────────────────

phase('Review')
log('Delegando revisão para pr-reviewer...')

const reviewStep = reviewPublishFactory(ctx)
const reviewResult = await reviewStep({
  prNumber: String(prNumber),
  branch,
  issueNumber: String(issueNumber),
})

if (!reviewResult.ok) {
  return { status: 'failed', reason: 'review_failed', issue_number: issueNumber, branch, pr_number: prNumber }
}

const review = reviewResult.outputs
const errorCount = review.bugs?.filter(b => b.severity === 'error').length ?? 0
log(`Revisão: ${review.verdict} — ${errorCount} erro(s)`)

if (review.verdict === 'reject') {
  return { status: 'rejected', issue_number: issueNumber, branch, pr_number: prNumber, review }
}

if (review.verdict === 'needs_fixes') {
  return { status: 'needs_fixes', issue_number: issueNumber, branch, pr_number: prNumber, review }
}

// ── Phase 6: Done ────────────────────────────────────────────────────────────

phase('Done')

if (dryRun) {
  log('[dry-run] Pularia prismanage github sync done')
  return {
    status: 'done',
    issue_number: issueNumber,
    branch,
    pr_number: prNumber,
    merged: false,
    dry_run: true,
    review,
  }
}

log('Finalizando via prismanage github sync done...')

const doneResult = await runPrismanage(['github', 'sync', 'done', issueTitle], { dryRun })
const doneData = firstResult(doneResult)

if (!doneData?.ok) {
  return { status: 'failed', reason: 'done_failed', issue_number: issueNumber, branch, pr_number: prNumber, details: doneResult }
}

log('Merge concluído')

return {
  status: 'done',
  issue_number: issueNumber,
  branch,
  pr_number: prNumber,
  merged: true,
  review,
}

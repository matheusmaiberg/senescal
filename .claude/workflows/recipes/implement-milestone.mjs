// Recipe: implement-milestone
//
// Descobre issues abertas do milestone ativo, isola o pipeline INTEIRO numa
// worktree dedicada (agent sync start milestone-<N>) e implementa cada uma em
// série: github-implementor implementa, pr-reviewer revisa, com loop de fix.
//
// NÃO usa compose — loop de impl+review+fix com lógica complexa (persona cache,
// cross-talk check, MAX_FIX_CYCLES). Os atômicos são chamados diretamente.

import discoverFactory from '../atomic/discover.mjs'
import classifyFactory from '../atomic/classify.mjs'
import pipelineFactory from '../atomic/pipeline.mjs'
import branchReviewFactory from '../atomic/branch-review.mjs'
import fixFactory from '../atomic/fix.mjs'
import { runPrismanage } from '../lib/cli.mjs'
import { firstResult } from '../lib/parsers.mjs'
import { packetBlock } from '../lib/packet.mjs'
import { IMPL_SCHEMA, extendSchema } from '../lib/schemas.mjs'

const IMPL_SCHEMA_STRICT = extendSchema(IMPL_SCHEMA, { required: ['issue_number'] })

export const meta = {
  name: 'implement-milestone',
  description: 'Descobre issues abertas do milestone ativo, isola o pipeline INTEIRO numa worktree dedicada (agent sync start milestone-<N>) e implementa cada uma em série: github-implementor implementa, pr-reviewer revisa, com loop de fix',
  phases: [
    { title: 'Discover', detail: 'Busca milestone ativo + issues abertas (read-only, dir compartilhado)' },
    { title: 'Isolate', detail: 'Isola o pipeline inteiro numa worktree dedicada — 1 escritor por dir (CLAUDE.md)' },
    { title: 'Classify', detail: 'Escolhe o papel de implementor por issue (roster) — no-op se só houver o papel legado único' },
    { title: 'Implement', detail: 'github-implementor — uma issue por vez, em série, na worktree isolada' },
    { title: 'Review', detail: 'pr-reviewer — verdict + até 2 ciclos de fix' },
  ],
}

// args = { milestone_number?: number }
const REPO = 'matheusmaiberg/prismanage.ai'
const MAX_FIX_CYCLES = 2

// WORKDIR: raiz do worktree PRINCIPAL do repo, resolvida em RUNTIME — usada só
// pela fase Discover (read-only). A fase Isolate troca WORKDIR para a worktree
// dedicada antes de qualquer implementação/commit.
const worktreePorcelain = String(await sh('git', ['worktree', 'list', '--porcelain'])).trim()
let WORKDIR = (worktreePorcelain.split('\n').find(line => line.startsWith('worktree ')) ?? '').replace(/^worktree\s+/, '')

const ctx = { agent, loadInstruction, getInstructionMeta, runPrismanage, firstResult, sh }

// ── Phase 1: Discover ────────────────────────────────────────────────────────

phase('Discover')
log('Buscando milestone ativo e issues abertas…')

const discoverStep = discoverFactory(ctx)
const discoverResult = await discoverStep({
  repo: REPO,
  milestoneNumber: args?.milestone_number != null ? String(args.milestone_number) : '',
})

if (!discoverResult.ok) {
  log('Discovery falhou ou foi cancelado')
  return { status: 'failed', reason: 'discovery_failed' }
}

const discovery = discoverResult.outputs

if (discovery.issues.length === 0) {
  log(`Milestone #${discovery.milestone_number} não tem issues abertas — nada a implementar`)
  return { status: 'no_issues', milestone_number: discovery.milestone_number, milestone_title: discovery.milestone_title }
}

log(`Milestone #${discovery.milestone_number} "${discovery.milestone_title}" — ${discovery.issues.length} issue(s), em série`)
log(`Ordem: ${discovery.issues.map(i => `#${i.number}`).join(' → ')}`)

// ── Phase 1.5: Isolate (isola o pipeline INTEIRO numa worktree dedicada) ────

phase('Isolate')

const agentName = `milestone-${discovery.milestone_number}`
log(`Isolando o pipeline em worktree dedicada (${agentName})…`)

const isolateResult = await runPrismanage([
  'agent', 'sync', 'start', agentName,
  '--task', `implementar milestone #${discovery.milestone_number} em série`,
])
const isolateData = firstResult(isolateResult)

if (!isolateData?.ok) {
  log(`ABORTADO: worktree "${agentName}" indisponível (provável outra janela já rodando este milestone).`)
  return {
    status: 'aborted',
    reason: 'milestone_already_running',
    details: isolateData?.message ?? isolateResult,
    hint: `prismanage agent check status ${agentName}`,
  }
}

const agentInfo = isolateData.agent ?? {}
WORKDIR = agentInfo.path || WORKDIR
log(`Worktree isolada: ${WORKDIR} (branch ${agentInfo.branch ?? '?'}) — a série roda LÁ, não no dir principal.`)

// ── Phase 1.6: Classify (roster buscado 1x fora do loop) ────────────────────

phase('Classify')

const rosterResult = await runPrismanage(['agent', 'check', 'roster', '--role-group', 'implementor'])
const implementorRoles = firstResult(rosterResult)?.roster ?? []

phase('Implement')

// ── Phase 2+3: Implement → Review por issue, EM SÉRIE ────────────────────────

const results = []
const personaCache = new Map()

for (const issue of discovery.issues) {
  log(`— Issue #${issue.number}: implementando…`)

  // Classificação por issue (só roda se houver >1 papel configurado)
  let implementorRole = 'implementor'
  let claudeAgentType = 'github-implementor'
  if (implementorRoles.length === 1) {
    implementorRole = implementorRoles[0].role
    claudeAgentType = implementorRoles[0].claude_agent
  } else if (implementorRoles.length > 1) {
    const classifyStep = classifyFactory(ctx)
    const classResult = await classifyStep({
      rolesList: implementorRoles.map(r => r.role).join(', '),
      rolesJson: JSON.stringify(implementorRoles),
      issueTitle: issue.title,
      issueNumber: String(issue.number),
      repo: REPO,
    })
    implementorRole = classResult.outputs?.role ?? implementorRoles[0].role
    claudeAgentType = implementorRoles.find(r => r.role === implementorRole)?.claude_agent ?? 'github-implementor'
  }

  // Persona (se configurada) — cache por papel
  let personaData = personaCache.get(implementorRole)
  if (personaData === undefined) {
    const personaResult = await runPrismanage(['agent', 'check', 'persona', implementorRole])
    personaData = firstResult(personaResult)
    personaCache.set(implementorRole, personaData)
  }
  const personaIdentity = personaData?.has_persona
    ? (personaData.persona.email
      ? `git -c user.name="${personaData.persona.name}" -c user.email="${personaData.persona.email}"`
      : `git -c user.name="${personaData.persona.name}"`)
    : null
  const personaNote = personaData?.has_persona
    ? `Identidade desta invocação: você é ${personaData.persona.name}${personaData.persona.title ? `, ${personaData.persona.title}` : ''}.${personaData.persona.voice ? ` Voz: ${personaData.persona.voice}.` : ''} Para o Passo 0 (identidade), use o papel "${implementorRole}" (não o literal do seu arquivo de definição): \`prismanage agent check persona ${implementorRole} --json\`. Commite com \`${personaIdentity}\`.`
    : `Papel desta invocação: "${implementorRole}" (sem persona configurada — identidade padrão).`

  // Implementação
  const pipelineStep = pipelineFactory(ctx)
  let implResult = await pipelineStep({
    issueNumber: String(issue.number),
    issueTitle: issue.title,
    workdir: WORKDIR,
    repo: REPO,
    personaNote,
    milestoneTitle: discovery.milestone_title,
    agentType: claudeAgentType,
  })

  if (!implResult.ok) {
    log(`Issue #${issue.number}: implementação falhou (${implResult.outputs?.message ?? 'sem detalhe'}) — interrompendo a série (dependências)`)
    results.push({ issue_number: issue.number, ok: false, stage: 'implement', message: implResult.outputs?.message ?? 'falhou' })
    break
  }

  let impl = implResult.outputs

  // Checagem de sanidade contra cross-talk
  if (impl.issue_number !== issue.number) {
    log(`AVISO: implementor reportou issue_number=${impl.issue_number}, esperado #${issue.number} — possível cross-talk entre issues da série`)
  }

  // Estado do pipeline
  const stateResult = await runPrismanage([
    'github', 'sync', 'state', String(issue.number), 'review',
    '--note', `implementação concluída — ${(impl.commits ?? []).length} commit(s)`,
    '--actor', 'implementor',
  ])
  if (!firstResult(stateResult)?.ok) {
    log(`AVISO: não foi possível marcar pipeline:review na #${issue.number} (best-effort, prosseguindo)`)
  }

  // Review com loop de fix (máx. MAX_FIX_CYCLES)
  let verdict = null
  const branchReviewStep = branchReviewFactory(ctx)
  const fixStep = fixFactory(ctx)

  for (let cycle = 0; cycle <= MAX_FIX_CYCLES; cycle++) {
    const reviewResult = await branchReviewStep({
      branch: impl.branch,
      issueNumber: String(issue.number),
      workdir: WORKDIR,
      repo: REPO,
      packetBlock: packetBlock(issue.number, 'pr-reviewer', { repo: REPO }),
    })

    const review = reviewResult.ok ? reviewResult.outputs : null
    verdict = review?.verdict ?? 'reject'
    const errors = (review?.bugs ?? []).filter(b => b.severity === 'error')
    log(`Issue #${issue.number} ciclo ${cycle}: ${verdict} (${errors.length} erro(s))`)

    if (verdict === 'approve') break
    if (verdict === 'reject' || cycle === MAX_FIX_CYCLES) break

    const errorsForPrompt = errors.map(({ file, line, description, fix }) => ({ file, line, description, fix }))

    const fixResult = await fixStep({
      issueNumber: String(issue.number),
      branch: impl.branch,
      repo: REPO,
      bugsJson: JSON.stringify(errorsForPrompt, null, 2),
      personaNote,
      workdir: WORKDIR,
      agentType: claudeAgentType,
    })
    if (!fixResult.ok) { verdict = 'reject'; break }
    impl = fixResult.outputs
  }

  results.push({
    issue_number: issue.number,
    ok: verdict === 'approve',
    stage: 'review',
    verdict,
    branch: impl?.branch,
    files_changed: impl?.files_changed,
    summary: impl?.summary,
    commits: impl?.commits,
  })

  if (verdict !== 'approve') {
    log(`Issue #${issue.number}: ${verdict} após ${MAX_FIX_CYCLES} ciclo(s) — escale ao spec-planner para re-especificar. Série interrompida.`)
    break
  }
}

const succeeded = results.filter(r => r.ok).length
const failed = results.length - succeeded

log(`Concluído: ${succeeded} aprovada(s), ${failed} falha(s), ${discovery.issues.length - results.length} não iniciada(s)`)

return {
  status: failed === 0 && results.length === discovery.issues.length ? 'done' : 'partial',
  milestone_number: discovery.milestone_number,
  milestone_title: discovery.milestone_title,
  worktree: WORKDIR,
  agent_name: agentName,
  total: discovery.issues.length,
  succeeded,
  failed,
  results,
  next_steps: failed > 0
    ? 'Issue reprovada volta ao spec-planner para re-especificação'
    : `Push/PR por issue (cwd = ${WORKDIR} — a detecção de branch é pelo cwd): prismanage github sync push && prismanage github sync pr. Ao concluir a série: prismanage agent sync finish ${agentName}`,
}

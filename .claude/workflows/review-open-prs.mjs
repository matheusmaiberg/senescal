// Schema, prompt e bloco de contexto vêm da lib compartilhada (fonte única —
// milestone #29). Nada de schema/prompt inline neste workflow.
import { REVIEW_SCHEMA } from './lib/schemas.mjs'
import { loadInstruction, getInstructionMeta } from './lib/instructions.mjs'
import { packetBlock } from './lib/packet.mjs'

export const meta = {
  name: 'review-open-prs',
  description: 'Descobre dinamicamente PRs de <tipo>/issue-* abertos (feat/fix/refactor/docs/chore) e revisa cada um',
  phases: [
    { title: 'Discover', detail: 'Consulta PRs abertos via gh pr list e filtra branches <tipo>/issue-* (feat|fix|refactor|docs|chore)' },
    { title: 'Review', detail: 'Revisa cada PR descoberto com bug hunter' },
  ],
}

// args = { repo?: string }

const REPO = args?.repo ?? 'matheusmaiberg/prismanage.ai'

// REVIEW_SCHEMA: importado de ./lib/schemas.mjs (fonte única).

// ── Phase 1: Discover ────────────────────────────────────────────────────────

phase('Discover')
log(`Consultando PRs abertos em ${REPO}…`)

const raw = JSON.parse(
  (await sh('gh', ['pr', 'list', '--repo', REPO, '--state', 'open', '--json', 'number,headRefName,title', '--limit', '50']))
)

const prs = raw.filter(pr => /^(feat|fix|refactor|docs|chore)\/issue-\d+/.test(pr.headRefName))

if (prs.length === 0) {
  log('Nenhum PR de <tipo>/issue-* encontrado — nada a revisar')
  return { status: 'no_prs', repo: REPO }
}

log(`${prs.length} PR(s) encontrado(s): ${prs.map(p => `#${p.number} (${p.headRefName})`).join(', ')}`)

// ── Phase 2: Review ──────────────────────────────────────────────────────────

phase('Review')
log(`Revisando ${prs.length} PR(s)…`)

const results = []

for (const pr of prs) {
  log(`Revisando PR #${pr.number} — ${pr.title}`)

  // A branch segue <tipo>/issue-<N> (mesma convenção do filtro de Discover) —
  // a issue original quase sempre existe e carrega o playbook/spec/journal
  // que o diff sozinho não mostra. Extrai o número e aponta pro packet em vez
  // de revisar só o diff cru; sem match (branch fora do padrão), review
  // segue exatamente como antes.
  const issueMatch = /issue-(\d+)/.exec(pr.headRefName)
  const issueNumber = issueMatch ? Number(issueMatch[1]) : null

  // Bloco de contexto por papel (helper único em lib/packet.mjs). '' quando a
  // branch não casa <tipo>/issue-<N> → a instruction omite a seção.
  const prPacket = packetBlock(issueNumber, 'pr-reviewer', { repo: REPO })

  const reviewerMeta = await getInstructionMeta('pr-reviewer')
  const review = await agent(
    await loadInstruction('pr-reviewer', {
      prNumber: pr.number,
      prTitle: pr.title,
      branch: pr.headRefName,
      repo: REPO,
      diffCmd: `gh pr diff ${pr.number} --repo ${REPO}`,
      packetBlock: prPacket,
      issueNumber: issueNumber ?? '',
    }),
    // Com issue resolvida da branch, carrega o system prompt real do
    // pr-reviewer (critérios de bloqueio + arquitetura), mesmo padrão já
    // aplicado em agent-task.mjs/prismanage-task.mjs. Sem match, mantém o
    // comportamento ad hoc anterior (branch fora do padrão <tipo>/issue-<N>).
    { schema: REVIEW_SCHEMA, label: `bug-hunter-pr-${pr.number}`, phase: 'Review', ...(issueNumber ? { agentType: reviewerMeta.agents } : {}) },
  )

  const errorCount = review?.bugs?.filter(b => b.severity === 'error').length ?? 0
  const warnCount = review?.bugs?.filter(b => b.severity === 'warn').length ?? 0
  log(`PR #${pr.number}: ${review?.verdict} — ${errorCount} erro(s), ${warnCount} aviso(s)`)

  results.push({ pr, issue_number: issueNumber, review, errorCount, warnCount })
}

const approved = results.filter(r => r.review?.verdict === 'approve').length
const needsFixes = results.filter(r => r.review?.verdict === 'needs_fixes').length
const rejected = results.filter(r => r.review?.verdict === 'reject').length

return {
  status: 'done',
  repo: REPO,
  total: prs.length,
  approved,
  needs_fixes: needsFixes,
  rejected,
  results,
}

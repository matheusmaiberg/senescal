// Recipe: review-open-prs
//
// Descobre dinamicamente PRs de <tipo>/issue-* abertos (feat/fix/refactor/docs/chore)
// e revisa cada um. Usa compose com loop (discover + loop de reviews).
//
// Discover é um sh step cru (gh pr list) — não agent. A review é agent step.

import { compose, bakeSteps, createShStep } from '../lib/recipe.mjs'
import prReviewFactory from '../atomic/pr-review.mjs'
import { packetBlock } from '../lib/packet.mjs'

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

const ctx = { agent, loadInstruction, getInstructionMeta, sh }

// ── Phase 1: Discover (sh step — gh pr list) ────────────────────────────────

phase('Discover')
log(`Consultando PRs abertos em ${REPO}…`)

// Discover é sh step cru (não agent) — gh pr list é rápido e determinístico
const discoverFactory = createShStep(() => ({
  cmd: 'gh',
  args: ['pr', 'list', '--repo', REPO, '--state', 'open', '--json', 'number,headRefName,title', '--limit', '50'],
}))

const discoverSteps = bakeSteps([
  {
    name: 'discover',
    factory: discoverFactory,
    vars: {},
  },
], ctx)

const discoverResult = await compose('discover', discoverSteps)({})
if (!discoverResult.ok) return { status: 'failed', reason: 'discover_failed' }

const raw = JSON.parse(discoverResult.finalState.discover.raw)
const prs = raw.filter(pr => /^(feat|fix|refactor|docs|chore)\/issue-\d+/.test(pr.headRefName))

if (prs.length === 0) {
  log('Nenhum PR de <tipo>/issue-* encontrado — nada a revisar')
  return { status: 'no_prs', repo: REPO }
}

log(`${prs.length} PR(s) encontrado(s): ${prs.map(p => `#${p.number} (${p.headRefName})`).join(', ')}`)

// ── Phase 2: Review (loop de agent steps) ────────────────────────────────────

phase('Review')
log(`Revisando ${prs.length} PR(s)…`)

const results = []

for (const pr of prs) {
  log(`Revisando PR #${pr.number} — ${pr.title}`)

  const issueMatch = /issue-(\d+)/.exec(pr.headRefName)
  const issueNumber = issueMatch ? Number(issueMatch[1]) : null
  const prPacket = packetBlock(issueNumber, 'pr-reviewer', { repo: REPO })

  const reviewSteps = bakeSteps([
    {
      name: 'review',
      factory: prReviewFactory,
      vars: {
        prNumber: String(pr.number),
        prTitle: pr.title,
        branch: pr.headRefName,
        repo: REPO,
        diffCmd: `gh pr diff ${pr.number} --repo ${REPO}`,
        packetBlock: prPacket,
        issueNumber: issueNumber != null ? String(issueNumber) : '',
      },
    },
  ], ctx)

  const reviewResult = await compose(`review-${pr.number}`, reviewSteps)({
    prNumber: String(pr.number),
    prTitle: pr.title,
    branch: pr.headRefName,
    repo: REPO,
    diffCmd: `gh pr diff ${pr.number} --repo ${REPO}`,
    packetBlock: prPacket,
    issueNumber: issueNumber != null ? String(issueNumber) : '',
  })

  const review = reviewResult.ok ? reviewResult.finalState.review : null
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

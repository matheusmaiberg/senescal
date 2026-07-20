export const meta = {
  name: 'review-open-prs',
  description: 'Descobre dinamicamente PRs de <tipo>/issue-* abertos (feat/fix/refactor/docs/chore) e revisa cada um',
  phases: [
    { title: 'Discover', detail: 'Consulta PRs abertos via gh pr list e filtra branches <tipo>/issue-* (feat|fix|refactor|docs|chore)' },
    { title: 'Review', detail: 'Revisa cada PR descoberto com bug hunter' },
  ],
}

// args = { repo?: string }

const REPO = args?.repo ?? '{{REPO}}'

const REVIEW_SCHEMA = {
  type: 'object',
  required: ['verdict', 'bugs', 'summary'],
  properties: {
    verdict: { type: 'string', enum: ['approve', 'needs_fixes', 'reject'] },
    bugs: {
      type: 'array',
      items: {
        type: 'object',
        required: ['file', 'description', 'severity'],
        properties: {
          file: { type: 'string' },
          line: { type: 'number' },
          description: { type: 'string' },
          severity: { type: 'string', enum: ['error', 'warn', 'info'] },
          fix: { type: 'string' },
        },
      },
    },
    summary: { type: 'string' },
  },
}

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

  const review = await agent(
    `Você é um revisor de código crítico e bug hunter. Revise o PR abaixo:

**PR:** #${pr.number} — ${pr.title}
**Branch:** \`${pr.headRefName}\`
**Repo:** ${REPO}

## Sua missão

1. Obtenha o diff completo:
   \`\`\`
   gh pr diff ${pr.number} --repo ${REPO}
   \`\`\`

2. Leia os arquivos alterados no contexto do resto do codebase (use grep/read para entender dependências).

3. Procure ativamente por:
   - Bugs de lógica e casos de borda não tratados
   - Problemas de segurança (injeção, input não validado nas fronteiras do sistema)
   - Erros de TypeScript ou falta de tipagem
   - Falta de tratamento de erro para falhas REAIS (APIs externas, banco)
   - Regressões em comportamento existente

4. Seja crítico mas justo — só reporte problemas reais, não estilo.

Retorne: verdict=approve se está pronto pra merge, needs_fixes se tem bugs corrigíveis, reject se precisa reescrever.`,
    { schema: REVIEW_SCHEMA, label: `bug-hunter-pr-${pr.number}`, phase: 'Review' },
  )

  const errorCount = review?.bugs?.filter(b => b.severity === 'error').length ?? 0
  const warnCount = review?.bugs?.filter(b => b.severity === 'warn').length ?? 0
  log(`PR #${pr.number}: ${review?.verdict} — ${errorCount} erro(s), ${warnCount} aviso(s)`)

  results.push({ pr, review, errorCount, warnCount })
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

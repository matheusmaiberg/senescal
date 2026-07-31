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

  // A branch segue <tipo>/issue-<N> (mesma convenção do filtro de Discover) —
  // a issue original quase sempre existe e carrega o playbook/spec/journal
  // que o diff sozinho não mostra. Extrai o número e aponta pro packet em vez
  // de revisar só o diff cru; sem match (branch fora do padrão), review
  // segue exatamente como antes.
  const issueMatch = /issue-(\d+)/.exec(pr.headRefName)
  const issueNumber = issueMatch ? Number(issueMatch[1]) : null

  const packetBlock = issueNumber
    ? `\n**Contrato da issue #${issueNumber}** (a branch segue <tipo>/issue-<N> — carregue PRIMEIRO, é o playbook original):
  prismanage github check packet ${issueNumber} --role pr-reviewer
Fallback se degradar (sem auth/rede): gh issue view ${issueNumber} --repo ${REPO} --json state,body\n`
    : ''

  const review = await agent(
    `Você é um revisor de código crítico e bug hunter. Revise o PR abaixo:

**PR:** #${pr.number} — ${pr.title}
**Branch:** \`${pr.headRefName}\`
**Repo:** ${REPO}
${packetBlock}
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
    // Com issue resolvida da branch, carrega o system prompt real do
    // pr-reviewer (critérios de bloqueio + arquitetura), mesmo padrão já
    // aplicado em agent-task.mjs/prismanage-task.mjs. Sem match, mantém o
    // comportamento ad hoc anterior (branch fora do padrão <tipo>/issue-<N>).
    { schema: REVIEW_SCHEMA, label: `bug-hunter-pr-${pr.number}`, phase: 'Review', ...(issueNumber ? { agentType: 'pr-reviewer' } : {}) },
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

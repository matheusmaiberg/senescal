export const meta = {
  name: 'implement-milestone-issues',
  description: 'Descobre issues abertas do milestone ativo e implementa cada uma em série: sonnet implementa, opus revisa, com loop de fix',
  phases: [
    { title: 'Discover', detail: 'Busca milestone ativo + issues abertas', model: 'sonnet' },
    { title: 'Implement', detail: 'github-implementor (sonnet) — uma issue por vez, em série', model: 'sonnet' },
    { title: 'Review', detail: 'pr-reviewer (opus) — verdict + até 2 ciclos de fix', model: 'opus' },
  ],
}

// args = { milestone_number?: number }
//
// Política de modelos (FIXA): fable planeja (fora deste workflow, via spec-planner)
// → sonnet implementa → opus revisa. Execução em SÉRIE: os implementadores
// compartilham o working dir — paralelo colidiria branches; e sub-issues de
// uma fase costumam ser encadeadas por dependência (Depende de: #N).

const REPO = '{{REPO}}'
const WORKDIR = '{{WORKDIR}}'
const MAX_FIX_CYCLES = 2

const DISCOVERY_SCHEMA = {
  type: 'object',
  required: ['milestone_number', 'milestone_title', 'issues'],
  properties: {
    milestone_number: { type: 'number' },
    milestone_title: { type: 'string' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['number', 'title', 'body'],
        properties: {
          number: { type: 'number' },
          title: { type: 'string' },
          body: { type: 'string' },
        },
      },
    },
  },
}

const IMPL_SCHEMA = {
  type: 'object',
  required: ['issue_number', 'ok'],
  properties: {
    issue_number: { type: 'number' },
    ok: { type: 'boolean' },
    branch: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    files_changed: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
    message: { type: 'string' },
  },
}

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
log('Buscando milestone ativo e issues abertas…')

// A ORDEM vem do CLI (determinística) — o agente só executa comandos e junta os dados.
const discovery = await agent(
  `Você é um executor de comandos — NÃO tome nenhuma decisão. Execute e retorne.

1. Fila determinística (a ordem já vem resolvida pelo CLI — topological sort por dependências):
   \`\`\`
   node "${WORKDIR}/prismanage/bin/prismanage.mjs" github check queue ${args?.milestone_number ? `--milestone ${args.milestone_number} ` : ''}--json
   \`\`\`
   De \`results[0]\`: extraia \`milestone_number\`, \`milestone_title\` e \`queue\` (array já ordenado; ignore issues com \`playbook_ok: false\` — reporte-as em vez de implementá-las).

2. Bodies (a fila não os inclui):
   \`\`\`
   gh issue list --repo ${REPO} --milestone "<milestone_title>" --state open --json number,title,body --limit 100
   \`\`\`
   Faça o join por \`number\`, preservando EXATAMENTE a ordem da fila do passo 1.

3. Retorne milestone_number, milestone_title e o array de issues { number, title, body } na ordem da fila.`,
  { schema: DISCOVERY_SCHEMA, label: 'discovery', phase: 'Discover', model: 'sonnet' },
)

if (!discovery) {
  log('Discovery falhou ou foi cancelado')
  return { status: 'failed', reason: 'discovery_failed' }
}

if (discovery.issues.length === 0) {
  log(`Milestone #${discovery.milestone_number} não tem issues abertas — nada a implementar`)
  return { status: 'no_issues', milestone_number: discovery.milestone_number, milestone_title: discovery.milestone_title }
}

log(`Milestone #${discovery.milestone_number} "${discovery.milestone_title}" — ${discovery.issues.length} issue(s), em série`)
log(`Ordem: ${discovery.issues.map(i => `#${i.number}`).join(' → ')}`)

// ── Phase 2+3: Implement (sonnet) → Review (opus) por issue, EM SÉRIE ────────

const results = []

for (const issue of discovery.issues) {
  log(`— Issue #${issue.number}: implementando…`)

  let impl = await agent(
    `Implemente a issue abaixo no repositório ${REPO}. O body é o contrato — siga a
especificação à risca; se for ambígua, retorne ok:false com a dúvida exata (NÃO improvise).

VERIFICAÇÃO OBRIGATÓRIA (você não escolhe os comandos — eles estão declarados na issue):
após implementar e ANTES de commitar, rode:
  node "${WORKDIR}/prismanage/bin/prismanage.mjs" github check gates ${issue.number}
Só finalize com ok:true se TODOS os gates passarem; se falhar, corrija e rode de novo.

issue_number: ${issue.number}
title: ${issue.title}
milestone_title: ${discovery.milestone_title}
body:
${issue.body}`,
    { agentType: 'github-implementor', model: 'sonnet', schema: IMPL_SCHEMA, label: `implementor-${issue.number}`, phase: 'Implement' },
  )

  if (!impl?.ok) {
    log(`Issue #${issue.number}: implementação falhou (${impl?.message ?? 'sem detalhe'}) — interrompendo a série (dependências)`)
    results.push({ issue_number: issue.number, ok: false, stage: 'implement', message: impl?.message ?? 'falhou' })
    break
  }

  // Review com loop de fix (máx. MAX_FIX_CYCLES)
  let verdict = null
  for (let cycle = 0; cycle <= MAX_FIX_CYCLES; cycle++) {
    const review = await agent(
      `Revise o diff da branch abaixo contra a issue-playbook. Bloqueie bugs E violações
de arquitetura (DRY, ports & adapters, factory/registry, ISP, camadas).

pr_number: (ainda sem PR — revise a branch)
branch: ${impl.branch}
workdir: ${WORKDIR}

A issue implementada (contrato):
${issue.body}`,
      { agentType: 'pr-reviewer', model: 'opus', schema: REVIEW_SCHEMA, label: `review-${issue.number}-c${cycle}`, phase: 'Review' },
    )

    verdict = review?.verdict ?? 'reject'
    const errors = (review?.bugs ?? []).filter(b => b.severity === 'error')
    log(`Issue #${issue.number} ciclo ${cycle}: ${verdict} (${errors.length} erro(s))`)

    if (verdict === 'approve') break
    if (verdict === 'reject' || cycle === MAX_FIX_CYCLES) break

    impl = await agent(
      `Corrija os problemas apontados pela revisão na branch ${impl.branch} (issue #${issue.number}).
NÃO reimplemente do zero; corrija exatamente os itens listados e commite.

Bugs a corrigir:
${JSON.stringify(errors, null, 2)}

Issue original (contrato):
${issue.body}`,
      { agentType: 'github-implementor', model: 'sonnet', schema: IMPL_SCHEMA, label: `fix-${issue.number}-c${cycle}`, phase: 'Implement' },
    )
    if (!impl?.ok) { verdict = 'reject'; break }
  }

  results.push({ issue_number: issue.number, ok: verdict === 'approve', stage: 'review', verdict, branch: impl?.branch })

  if (verdict !== 'approve') {
    log(`Issue #${issue.number}: ${verdict} após ${MAX_FIX_CYCLES} ciclo(s) — escale ao spec-planner (fable) p/ re-especificar. Série interrompida.`)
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
  total: discovery.issues.length,
  succeeded,
  failed,
  results,
  next_steps: failed > 0
    ? 'Issue reprovada volta ao spec-planner (fable) para re-especificação'
    : 'Criar PRs: prismanage github sync push && prismanage github sync pr',
}

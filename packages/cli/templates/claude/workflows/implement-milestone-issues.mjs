export const meta = {
  name: 'implement-milestone-issues',
  description: 'Descobre issues abertas do milestone ativo e implementa cada uma via github-implementor',
  phases: [
    { title: 'Discover', detail: 'Busca milestone ativo + issues abertas via prismanage github check context' },
    { title: 'Implement', detail: 'Implementa cada issue em paralelo com github-implementor' },
  ],
}

// args = { milestone_number?: number }

const REPO = '{{REPO}}'
const WORKDIR = '{{WORKDIR}}'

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
    pr_number: { type: 'number' },
    pr_url: { type: 'string' },
    branch: { type: 'string' },
    message: { type: 'string' },
  },
}

// ── Phase 1: Discover ────────────────────────────────────────────────────────

phase('Discover')
log('Buscando milestone ativo e issues abertas…')

const discovery = await agent(
  `Você é um agente de descoberta. Sua missão é retornar o milestone ativo e as issues abertas dele.

Passos:

1. Descubra o milestone ativo:
   \`\`\`
   node "${WORKDIR}/prismanage/bin/prismanage.mjs" github check milestone --json
   \`\`\`
   Extraia: milestone_number (número inteiro) e milestone_title (string).
   ${args?.milestone_number ? `Milestone solicitado: #${args.milestone_number}` : ''}

2. Liste as issues abertas do milestone:
   \`\`\`
   gh issue list --repo ${REPO} --milestone <milestone_number> --state open --json number,title,body --limit 100
   \`\`\`

3. Retorne a estrutura com milestone_number, milestone_title e array de issues.
   Cada issue: { number, title, body } — sem assignees, sem labels, sem outros campos.`,
  { schema: DISCOVERY_SCHEMA, label: 'discovery', phase: 'Discover' },
)

if (!discovery) {
  log('Discovery falhou ou foi cancelado')
  return { status: 'failed', reason: 'discovery_failed' }
}

if (discovery.issues.length === 0) {
  log(`Milestone #${discovery.milestone_number} não tem issues abertas — nada a implementar`)
  return { status: 'no_issues', milestone_number: discovery.milestone_number, milestone_title: discovery.milestone_title }
}

log(`Milestone #${discovery.milestone_number} "${discovery.milestone_title}" — ${discovery.issues.length} issue(s) para implementar`)
log(`Issues: ${discovery.issues.map(i => `#${i.number}`).join(', ')}`)

// ── Phase 2: Implement ───────────────────────────────────────────────────────

phase('Implement')
log(`Implementando ${discovery.issues.length} issue(s)…`)

const results = await Promise.all(
  discovery.issues.map(issue =>
    agent(
      `Você é o github-implementor. Implemente a issue abaixo no repositório ${REPO}.

issue_number: ${issue.number}
title: ${issue.title}
body: ${issue.body}
milestone_title: ${discovery.milestone_title}

Siga o checklist de 9 passos do seu system prompt.`,
      { schema: IMPL_SCHEMA, label: `implementor-${issue.number}`, phase: 'Implement' },
    )
  )
)

const succeeded = results.filter(r => r?.ok).length
const failed = results.filter(r => !r?.ok).length

log(`Implementação concluída: ${succeeded} ok, ${failed} falha(s)`)

return {
  status: 'done',
  milestone_number: discovery.milestone_number,
  milestone_title: discovery.milestone_title,
  total: discovery.issues.length,
  succeeded,
  failed,
  results,
}

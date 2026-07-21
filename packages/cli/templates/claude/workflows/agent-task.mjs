export const meta = {
  name: 'agent-task',
  description: 'Executa tarefa de código em worktree isolada, revisa bugs e retorna branch p/ merge',
  phases: [
    { title: 'Execute', detail: 'Agente executor implementa a tarefa em worktree isolada' },
    { title: 'Review', detail: 'Bug hunter revisa a implementação' },
  ],
}

// args = { task: string, context?: string, issue?: string|number, role?: string }
//
// Handoff determinístico (#199): quando `issue` (ref: número ou owner/repo#N) é
// passado, o SUBAGENTE auto-carrega seu recorte de contexto POR PAPEL via
// `prismanage github check packet <issue> --role <role>` — o body NÃO trafega
// pela janela de quem delega. `context` (livre) é preservado como COMPLEMENTO.
// Sem `issue`, o workflow segue funcionando só com `task`/`context` (compat).

const EXECUTION_SCHEMA = {
  type: 'object',
  required: ['branch', 'commits', 'summary', 'files_changed', 'checks_passed'],
  properties: {
    branch: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
    files_changed: { type: 'array', items: { type: 'string' } },
    warnings: { type: 'array', items: { type: 'string' } },
    checks_passed: { type: 'boolean' },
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

const rawArgs = typeof args === 'string' ? JSON.parse(args) : (args ?? {})
const task = rawArgs.task
const context = rawArgs.context || ''
const issueRef = rawArgs.issue != null ? String(rawArgs.issue) : ''
const role = rawArgs.role || 'implementor'

if (!task) throw new Error('args.task é obrigatório')

// Bloco de auto-carga de contexto POR PAPEL (#199). Só entra no prompt quando há
// `issue`: o subagente monta o contrato ele mesmo, FORA da janela do orquestrador.
// Fallback documentado: se o comando degradar (sem auth/rede), cai no `gh issue view`.
const packetBlock = issueRef
  ? `## Seu contexto (carregue PRIMEIRO — é o contrato)

Antes de qualquer coisa, rode para carregar o recorte determinístico do seu papel:
\`\`\`
prismanage github check packet ${issueRef} --role ${role}
\`\`\`
Esse recorte (body-playbook + spec + reviews + journal) é o contrato — implemente à risca.
Fallback se o comando degradar (sem auth/rede, seções marcadas \`[missing]\`): \`gh issue view ${issueRef} --json state,body\`.

`
  : ''

// ── Phase 1: Executor ────────────────────────────────────────────────────────

phase('Execute')
log(`Iniciando executor para: ${task.slice(0, 80)}…`)

const execution = await agent(
  `Você é um agente de código autônomo. Sua tarefa:

${task}

${packetBlock}${context ? `\nContexto adicional${issueRef ? ' (complementa o recorte acima)' : ''}:\n${context}\n` : ''}

## Instruções obrigatórias

1. Implemente a tarefa completamente no codebase atual (você está em uma worktree isolada).
2. Após implementar, rode a verificação apropriada ao que você tocou —
   adapte ao pacote/diretório real editado, não assuma um path fixo. Exemplo
   deste monorepo: \`cd packages/cli && node --test\` (se mexeu no CLI). Se
   esse não bater com o que você editou, procure o script de teste/typecheck
   do pacote correto (\`package.json\` → \`scripts\`) antes de reportar
   \`checks_passed\`.
3. Faça git add dos arquivos modificados e commite:
   \`\`\`
   git add <arquivo1> <arquivo2> ...
   git commit -m "feat: <descrição concisa do que foi feito>"
   \`\`\`
4. Descubra sua branch atual: \`git branch --show-current\`
5. Retorne estrutura com o que foi feito.

## Regras de qualidade
- Não adicione comentários que expliquem O QUE o código faz (nomes já explicam).
- Não adicione tratamento de erro para cenários impossíveis.
- Não crie arquivos de documentação ou README.
- Prefira editar arquivos existentes a criar novos.
- Não implemente mais do que o pedido.`,
  // Com issue vinculada, carrega o system prompt real do github-implementor
  // (checklist pré-commit + princípios de arquitetura). Sem issue, é tarefa
  // livre — o prompt ad hoc acima basta, não force o subagente especializado.
  { isolation: 'worktree', schema: EXECUTION_SCHEMA, label: 'executor', phase: 'Execute', ...(issueRef ? { agentType: 'github-implementor' } : {}) },
)

if (!execution) {
  log('Executor falhou ou foi cancelado')
  return { status: 'failed', reason: 'executor_failed' }
}

if (execution.commits.length === 0) {
  log('Executor não fez commits — nada a revisar')
  return { status: 'no_changes', execution }
}

log(`Executor concluído — branch: ${execution.branch} | ${execution.commits.length} commit(s)`)
log(`Arquivos: ${execution.files_changed.join(', ')}`)

// ── Phase 2: Bug Hunter ──────────────────────────────────────────────────────

phase('Review')
log('Bug hunter revisando implementação…')

const reviewPacketBlock = issueRef
  ? `\n**Contrato (carregue PRIMEIRO):** rode \`prismanage github check packet ${issueRef} --role pr-reviewer\` para o recorte de aceite/contexto do seu papel. Fallback se degradar: \`gh issue view ${issueRef} --json state,body\`.\n`
  : ''

const review = await agent(
  `Você é um revisor de código crítico e bug hunter. Um agente implementou esta tarefa:

**Tarefa:** ${task}
${reviewPacketBlock}

**O que foi feito:**
${execution.summary}

**Branch:** \`${execution.branch}\`
**Arquivos alterados:** ${execution.files_changed.join(', ')}
**Commits:** ${execution.commits.join('; ')}
${execution.warnings?.length ? `**Avisos do executor:** ${execution.warnings.join('; ')}` : ''}

## Sua missão

1. Rode o diff para ver as mudanças:
   \`\`\`
   git diff origin/master...${execution.branch}
   \`\`\`
   Ou arquivo a arquivo:
   \`\`\`
   git diff origin/master...${execution.branch} -- <arquivo>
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
  // Com issue vinculada, carrega o system prompt real do pr-reviewer (critérios
  // de bloqueio + arquitetura). Sem issue, o prompt ad hoc acima basta.
  { schema: REVIEW_SCHEMA, label: 'bug-hunter', phase: 'Review', ...(issueRef ? { agentType: 'pr-reviewer' } : {}) },
)

const errorCount = review?.bugs?.filter((b) => b.severity === 'error').length ?? 0
const warnCount = review?.bugs?.filter((b) => b.severity === 'warn').length ?? 0
log(`Revisão: ${review?.verdict} — ${errorCount} erro(s), ${warnCount} aviso(s)`)

if (execution.checks_passed === false) {
  log('AVISO: executor reportou checks_passed=false — revisão prossegue, mas merge não deveria ser automático')
}

return {
  status: 'done',
  branch: execution.branch,
  execution,
  review,
  ready_to_merge: review?.verdict === 'approve' && execution.checks_passed !== false,
  next_steps: review?.verdict === 'approve' && execution.checks_passed !== false
    ? `git merge ${execution.branch} (ou criar PR com gh pr create --head ${execution.branch})`
    : execution.checks_passed === false
      ? `Checks falharam (checks_passed=false) na branch ${execution.branch} — corrija antes de prosseguir`
      : `Corrija os ${errorCount} erro(s) na branch ${execution.branch} antes de mergear`,
}

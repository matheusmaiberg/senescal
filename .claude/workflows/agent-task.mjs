// Schemas, prompts e o bloco de contexto vêm da lib compartilhada (fonte única
// — milestone #29). Nada de schema/prompt inline neste workflow.
import { EXECUTION_SCHEMA, REVIEW_SCHEMA } from './lib/schemas.mjs'
import { loadInstruction, getInstructionMeta } from './lib/instructions.mjs'
import { packetBlock } from './lib/packet.mjs'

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

// EXECUTION_SCHEMA e REVIEW_SCHEMA: importados de ./lib/schemas.mjs (fonte única).

const rawArgs = typeof args === 'string' ? JSON.parse(args) : (args ?? {})
const task = rawArgs.task
const context = rawArgs.context || ''
const issueRef = rawArgs.issue != null ? String(rawArgs.issue) : ''
const role = rawArgs.role || 'implementor'

if (!task) throw new Error('args.task é obrigatório')

// Bloco de auto-carga de contexto POR PAPEL (#199) — helper único em lib/packet.mjs.
// Só entra no prompt quando há `issue`: o subagente monta o contrato ele mesmo,
// FORA da janela do orquestrador ('' quando sem issue → a instruction omite a seção).
const executorPacket = packetBlock(issueRef, role)

// ── Phase 1: Executor ────────────────────────────────────────────────────────

phase('Execute')
log(`Iniciando executor para: ${task.slice(0, 80)}…`)

const executorMeta = await getInstructionMeta('executor')
const execution = await agent(
  await loadInstruction('executor', {
    task,
    context,
    issue: issueRef,
    packetBlock: executorPacket,
  }),
  // Com issue vinculada, carrega o system prompt real do github-implementor
  // (checklist pré-commit + princípios de arquitetura). Sem issue, é tarefa
  // livre — a instruction acima basta, não force o subagente especializado.
  { isolation: executorMeta.isolation, schema: EXECUTION_SCHEMA, label: 'executor', phase: 'Execute', ...(issueRef ? { agentType: executorMeta.agents } : {}) },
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

const reviewPacket = packetBlock(issueRef, 'pr-reviewer')

const reviewerMeta = await getInstructionMeta('code-reviewer-task')
const review = await agent(
  await loadInstruction('code-reviewer-task', {
    task,
    summary: execution.summary,
    branch: execution.branch,
    filesChanged: execution.files_changed.join(', '),
    commits: execution.commits.join('; '),
    warnings: execution.warnings?.length ? execution.warnings.join('; ') : '',
    packetBlock: reviewPacket,
  }),
  // Com issue vinculada, carrega o system prompt real do pr-reviewer (critérios
  // de bloqueio + arquitetura). Sem issue, a instruction acima basta.
  { schema: REVIEW_SCHEMA, label: 'bug-hunter', phase: 'Review', ...(issueRef ? { agentType: reviewerMeta.agents } : {}) },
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

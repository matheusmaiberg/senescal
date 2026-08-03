// Recipe: agent-task
//
// Executa tarefa de código em worktree isolada, revisa bugs e retorna branch
// p/ merge. Usa compose() — fluxo linear simples (execute → review).
//
// Handoff determinístico (#199): quando `issue` (ref: número ou owner/repo#N) é
// passado, o SUBAGENTE auto-carrega seu recorte de contexto POR PAPEL via
// `prismanage github check packet <issue> --role <role>` — o body NÃO trafega
// pela janela de quem delega. `context` (livre) é preservado como COMPLEMENTO.
// Sem `issue`, o workflow segue funcionando só com `task`/`context` (compat).

import { compose, bakeSteps } from '../lib/recipe.mjs'
import executeFactory from '../atomic/execute.mjs'
import reviewTaskFactory from '../atomic/review-task.mjs'
import { packetBlock } from '../lib/packet.mjs'

export const meta = {
  name: 'agent-task',
  description: 'Executa tarefa de código em worktree isolada, revisa bugs e retorna branch p/ merge',
  phases: [
    { title: 'Execute', detail: 'Agente executor implementa a tarefa em worktree isolada' },
    { title: 'Review', detail: 'Bug hunter revisa a implementação' },
  ],
}

// args = { task: string, context?: string, issue?: string|number, role?: string }
const rawArgs = typeof args === 'string' ? JSON.parse(args) : (args ?? {})
const task = rawArgs.task
const context = rawArgs.context || ''
const issueRef = rawArgs.issue != null ? String(rawArgs.issue) : ''
const role = rawArgs.role || 'implementor'

if (!task) throw new Error('args.task é obrigatório')

// Bloco de auto-carga de contexto POR PAPEL (#199) — helper único em lib/packet.mjs.
const executorPacket = packetBlock(issueRef, role)
const reviewPacket = packetBlock(issueRef, 'pr-reviewer')

// ctx injeta as globals do harness pras factories
const ctx = { agent, loadInstruction, getInstructionMeta }

const steps = bakeSteps([
  {
    name: 'execute',
    factory: executeFactory,
    vars: {
      task: '{{task}}',
      context: '{{context}}',
      issue: '{{issue}}',
      packetBlock: '{{executorPacket}}',
    },
  },
  {
    name: 'review',
    factory: reviewTaskFactory,
    // Review SÓ roda se o executor fez commits
    when: (state) => state.execute?.commits?.length > 0,
    vars: {
      task: '{{task}}',
      summary: (s) => s.execute?.summary || '',
      branch: (s) => s.execute?.branch || '',
      filesChanged: (s) => (s.execute?.files_changed || []).join(', '),
      commits: (s) => (s.execute?.commits || []).join('; '),
      warnings: (s) => (s.execute?.warnings?.length ? s.execute.warnings.join('; ') : ''),
      packetBlock: '{{reviewPacket}}',
      issueRef: '{{issue}}',
    },
  },
], ctx)

const result = await compose('agent-task', steps)({
  task,
  context,
  issue: issueRef,
  executorPacket,
  reviewPacket,
})

if (!result.ok) {
  log('Executor ou revisão falhou')
  return { status: 'failed', reason: result.history.at(-1)?.outputs?.reason || 'unknown', history: result.history }
}

const execution = result.finalState.execute
const review = result.finalState.review

// Sem commits → nada a revisar (review pulado por `when`)
if (!execution || execution.commits.length === 0) {
  log('Executor não fez commits — nada a revisar')
  return { status: 'no_changes', execution }
}

log(`Executor concluído — branch: ${execution.branch} | ${execution.commits.length} commit(s)`)
log(`Arquivos: ${execution.files_changed.join(', ')}`)

if (review) {
  const errorCount = review.bugs?.filter((b) => b.severity === 'error').length ?? 0
  const warnCount = review.bugs?.filter((b) => b.severity === 'warn').length ?? 0
  log(`Revisão: ${review.verdict} — ${errorCount} erro(s), ${warnCount} aviso(s)`)
}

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
      : `Corrija os ${review?.bugs?.filter(b => b.severity === 'error').length ?? 0} erro(s) na branch ${execution.branch} antes de mergear`,
}

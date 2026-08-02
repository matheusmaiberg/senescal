// Atômico: execute (executor.md)
//
// Executor de tarefa autônoma em worktree isolada. Receve task/context/issue
// e retorna { branch, commits, summary, files_changed, checks_passed }.
// Quando há issue vinculada, carrega o system prompt do github-implementor
// via agentType do meta da instruction.

import { createAgentStep } from '../lib/recipe.mjs'
import { EXECUTION_SCHEMA } from '../lib/schemas.mjs'

export default createAgentStep('executor', EXECUTION_SCHEMA, (vars, meta) => ({
  isolation: 'worktree',
  phase: 'Execute',
  // Com issue vinculada, carrega o system prompt real do github-implementor
  // (checklist pré-commit + princípios de arquitetura). Sem issue, tarefa livre.
  ...(vars.issue ? { agentType: meta.agents } : {}),
}))

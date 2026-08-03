// Atômico: review-task (code-reviewer-task.md)
//
// Bug hunter que revisa implementação em branch isolada (agent-task). Recebe
// task/summary/branch/filesChanged/commits/warnings/packetBlock e retorna
// { verdict, bugs, summary }. Com issue vinculada, carrega o system prompt
// do pr-reviewer.

import { createAgentStep } from '../lib/recipe.mjs'
import { REVIEW_SCHEMA } from '../lib/schemas.mjs'

export default createAgentStep('code-reviewer-task', REVIEW_SCHEMA, (vars, meta) => ({
  phase: 'Review',
  // Com issue vinculada, carrega o system prompt real do pr-reviewer
  ...(vars.issueRef ? { agentType: meta.agents } : {}),
}))

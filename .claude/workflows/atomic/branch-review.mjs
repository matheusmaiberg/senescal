// Atômico: branch-review (branch-reviewer.md)
//
// Revisor de diff em branch (implement-milestone). Recebe branch/issueNumber/
// workdir/repo/packetBlock e retorna { verdict, bugs, summary }. Sempre
// carrega o agentType do meta (pr-reviewer).

import { createAgentStep } from '../lib/recipe.mjs'
import { REVIEW_SCHEMA } from '../lib/schemas.mjs'

export default createAgentStep('branch-reviewer', REVIEW_SCHEMA, (vars, meta) => ({
  agentType: meta.agents,
  phase: 'Review',
}))

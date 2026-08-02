// Atômico: pr-review (pr-reviewer.md)
//
// Revisor de PR aberto (review-open-prs). Recebe prNumber/prTitle/branch/
// repo/diffCmd/packetBlock/issueNumber e retorna { verdict, bugs, summary }.
// Com issue resolvida da branch, carrega o system prompt do pr-reviewer.

import { createAgentStep } from '../lib/recipe.mjs'
import { REVIEW_SCHEMA } from '../lib/schemas.mjs'

export default createAgentStep('pr-reviewer', REVIEW_SCHEMA, (vars, meta) => ({
  phase: 'Review',
  // Com issue resolvida da branch, carrega o system prompt real
  ...(vars.issueNumber ? { agentType: meta.agents } : {}),
}))

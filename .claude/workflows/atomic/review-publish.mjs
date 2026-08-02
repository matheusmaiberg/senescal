// Atômico: review-publish (pr-reviewer-publish.md)
//
// Revisor que faz review COM publicação de comentário no PR + atualização de
// estado. Recebe prNumber/branch/issueNumber e retorna { verdict, bugs,
// summary, message }. Diferente de pr-review (diff cru, sem publicação).

import { createAgentStep } from '../lib/recipe.mjs'
import { REVIEW_SCHEMA } from '../lib/schemas.mjs'

export default createAgentStep('pr-reviewer-publish', REVIEW_SCHEMA, (vars, meta) => ({
  agentType: meta.agents,
  phase: 'Review',
}))

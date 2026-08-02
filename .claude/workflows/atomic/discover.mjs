// Atômico: discover (discover-milestone.md)
//
// Descobridor de milestone + issues abertas. Receve repo/milestoneNumber e
// retorna { milestone_number, milestone_title, issues[] }. Agent sem
// agentType (roda no agente padrão).

import { createAgentStep } from '../lib/recipe.mjs'
import { DISCOVERY_SCHEMA } from '../lib/schemas.mjs'

export default createAgentStep('discover-milestone', DISCOVERY_SCHEMA, {
  phase: 'Discover',
})

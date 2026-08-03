// Atômico: replan (issue-replanner.md)
//
// Re-planejador de issues (escalado após Verify reprovar). Recebe feature/
// fase/milestoneNumber/problems/umbrellaIssue/issuesList e retorna
// { umbrella_issue, issues[], notes }. Sempre roda como spec-planner.

import { createAgentStep } from '../lib/recipe.mjs'
import { PLAN_SCHEMA } from '../lib/schemas.mjs'

export default createAgentStep('issue-replanner', PLAN_SCHEMA, (vars, meta) => ({
  agentType: meta.agents,
  phase: 'Plan',
}))

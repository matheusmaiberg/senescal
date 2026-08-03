// Atômico: plan (planner.md)
//
// Planejador de issues-playbook. Receve feature/fase/milestoneNumber/
// milestoneTitle e retorna { umbrella_issue, issues[], notes }.
// Pode rodar como agente genérico (sem agentType) OU como spec-planner
// — o recipe decide via vars.forceSpecPlanner.

import { createAgentStep } from '../lib/recipe.mjs'
import { PLAN_SCHEMA } from '../lib/schemas.mjs'

export default createAgentStep('planner', PLAN_SCHEMA, (vars, meta) => ({
  phase: 'Plan',
  // Quando forçado, carrega o agentType do spec-planner
  ...(vars.forceSpecPlanner ? { agentType: meta.agents } : {}),
}))

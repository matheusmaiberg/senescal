// Atômico: implement (issue-implementor.md)
//
// Implementador de issue na branch atual (sem isolation). Receve
// task/context/issueNumber/branch/personaPreamble e retorna { ok, branch,
// commits, files_changed, summary }. O agentType é injetado pelo recipe
// via extraOpts (persona do roster), não pelo meta da instruction.

import { createAgentStep } from '../lib/recipe.mjs'
import { IMPL_SCHEMA } from '../lib/schemas.mjs'

export default createAgentStep('issue-implementor', IMPL_SCHEMA, (vars) => ({
  phase: 'Implement',
  ...(vars.agentType ? { agentType: vars.agentType } : {}),
}))

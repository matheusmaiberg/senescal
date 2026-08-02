// Atômico: pipeline (pipeline-implementor.md)
//
// Implementador em pipeline (milestone). Recebe issueNumber/issueTitle/workdir/
// repo/personaNote/milestoneTitle e retorna { ok, issue_number, branch, commits,
// files_changed, summary }. Schema estrito (issue_number obrigatório) —
// checagem de sanidade contra cross-talk entre issues da série.

import { createAgentStep } from '../lib/recipe.mjs'
import { IMPL_SCHEMA, extendSchema } from '../lib/schemas.mjs'

const IMPL_SCHEMA_STRICT = extendSchema(IMPL_SCHEMA, { required: ['issue_number'] })

export default createAgentStep('pipeline-implementor', IMPL_SCHEMA_STRICT, (vars) => ({
  phase: 'Implement',
  ...(vars.agentType ? { agentType: vars.agentType } : {}),
}))

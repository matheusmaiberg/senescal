// Atômico: fix (issue-fixer.md)
//
// Corretor de bugs encontrados pelo reviewer. Receve issueNumber/branch/
// bugsJson/personaNote/workdir e retorna { ok, branch, commits, files_changed }.
// Mesmo schema do implement (IMPL_SCHEMA_STRICT), mesmo agentType.

import { createAgentStep } from '../lib/recipe.mjs'
import { IMPL_SCHEMA } from '../lib/schemas.mjs'
import { extendSchema } from '../lib/schemas.mjs'

const IMPL_SCHEMA_STRICT = extendSchema(IMPL_SCHEMA, { required: ['issue_number'] })

export default createAgentStep('issue-fixer', IMPL_SCHEMA_STRICT, (vars) => ({
  phase: 'Implement',
  ...(vars.agentType ? { agentType: vars.agentType } : {}),
}))

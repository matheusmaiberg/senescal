// Atômico: verify (verify-plan.md)
//
// Verificador de cobertura e executabilidade do plano. Receve
// milestoneNumber/issuesList e retorna { ears_ok, playbook_ok, queue_ready,
// problems[] }. Agent sem agentType (roda no agente padrão; é quase
// determinístico — CLI deps/ears/playbook/queue por baixo).

import { createAgentStep } from '../lib/recipe.mjs'
import { VERIFY_SCHEMA } from '../lib/schemas.mjs'

export default createAgentStep('verify-plan', VERIFY_SCHEMA, {
  phase: 'Verify',
})

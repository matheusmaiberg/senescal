// Atômico: classify (classifier.md)
//
// Classificador de papel de implementor. Receve rolesList/issueTitle/context
// (e opcionalmente issueNumber/repo) e retorna { role }. O schema é DINÂMICO
// — construído em runtime a partir do roster de papéis disponíveis. Por isso
// usa extraOpts como função que recebe vars com rolesJson parseado.

import { createAgentStep } from '../lib/recipe.mjs'
import { classifySchema } from '../lib/schemas.mjs'

export default createAgentStep('classifier', null, (vars) => {
  const roles = JSON.parse(vars.rolesJson || '[]')
  return {
    schema: classifySchema(roles),
    phase: 'Classify',
  }
})

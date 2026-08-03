// Atômico: generate (CLI: docs make milestone-from-spec)
//
// NÃO é agent — é CLI step. Gera o milestone da spec via parsing puro
// (zero IA). Recebe feature/fase e retorna { milestone_number, title }.

import { createCliStep } from '../lib/recipe.mjs'

export default createCliStep((vars) => [
  'docs', 'make', 'milestone-from-spec',
  vars.feature, '--fase', String(vars.fase), '--create',
])

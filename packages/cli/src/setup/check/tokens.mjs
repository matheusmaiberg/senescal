/**
 * setup/check/tokens.mjs — Preflight de credenciais (barato, antes de qualquer operação)
 *
 * Valida TODOS os tokens de uma vez para a IA não perder tempo descobrindo
 * auth quebrada no meio de uma operação. Checks canônicos em lib/tokens.mjs
 * (compartilhados com release/lib/ready).
 *
 * Comando: senescal setup check tokens
 */

import { checkGhAsync, checkNpmAsync, checkPersonaTokens, checkSettingsProviderEnv } from '../../lib/tokens.mjs';

export default {
  name: 'setup-check-tokens',
  description: 'Preflight de credenciais (gh + npm) — rode antes de operações para não perder tempo com auth quebrada',
  severity: 'error',
  when: ['manual'],
  supports_dry_run: false,
  usage: ['senescal setup check tokens'],

  async run(ctx) {
    const { log, paths } = ctx;

    log.info('Validando credenciais…');
    // gh ∥ npm são independentes (sem dado compartilhado) → rodam concorrentes;
    // settings:provider-env e personas são leituras síncronas (instantâneas),
    // envoltas em Promise.resolve só para manter o array homogêneo. Ordem:
    // gh, npm, settings:provider-env, …personas.
    const results = await Promise.all([
      checkGhAsync(),
      checkNpmAsync(paths.root),
      Promise.resolve(checkSettingsProviderEnv(paths.root)),
      ...checkPersonaTokens().map((p) => Promise.resolve(p)),
    ]);

    const details = results.map((r) => `${r.ok ? '✓' : r.optional ? '·' : '✗'} ${r.name}: ${r.detail}${r.fix ? ` — fix: ${r.fix}` : ''}`);
    const broken = results.filter((r) => !r.ok && !r.optional);

    if (broken.length > 0) {
      return {
        ok: false,
        message: `${broken.length} credencial(is) quebrada(s): ${broken.map((r) => r.name).join(', ')}`,
        fix_hint: broken.map((r) => r.fix).filter(Boolean).join(' · '),
        details,
      };
    }

    return {
      ok: true,
      message: `Credenciais ok: ${results.filter((r) => r.ok).map((r) => r.name).join(', ')}${results.some((r) => !r.ok && r.optional) ? ' (npm opcional ausente)' : ''}`,
      details,
    };
  },
};

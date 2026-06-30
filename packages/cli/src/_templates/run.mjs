/**
 * Template: run.mjs
 *
 * Pipeline completo — orquestra múltiplos plugins (check + make + sync + deploy).
 *
 * IMPORTANTE:
 * - --dry-run é obrigatório como modo de simulação.
 * - Falha fast: para no primeiro check com severity 'error' que retorna ok: false.
 * - Dependências devem ser orquestradas manualmente no run() (depends é metadata não consumida).
 *
 * Copiar para: scripts/src/<domain>/run/<nome>.mjs
 * Comando resultante: prismanage <domain> run <nome>
 *
 * Uso:
 *   cp scripts/src/_templates/run.mjs scripts/src/build/run/full.mjs
 */

export default {
  // ── Metadados (obrigatórios) ────────────────────────────────────────────

  name: 'run-nome',

  description: 'Descrição do pipeline completo',

  when: ['manual', 'ci'],

  supports_dry_run: true,

  /**
   * Dependências declaradas explicitamente (metadata apenas — não consumida pelo runner).
   * Formato: 'domain action subcommand'
   */
  depends: [
    // 'content check frontmatter',
    // 'content check encoding',
  ],

  // ── Execução ────────────────────────────────────────────────────────────

  /**
   * @param {object} ctx
   * @param {object} ctx.log
   * @param {object} ctx.paths
   * @param {object} ctx.config
   * @param {object} ctx.args       — { positional, flags, dryRun }
   *
   * @returns {Promise<{
   *   ok: boolean,
   *   message?: string,
   *   fix_hint?: string|null,
   *   details?: string[],
   *   open_questions?: string[],
   *   dry_run?: boolean,
   *   steps?: object[],
   * }>}
   */
  async run(ctx) {
    const { log, paths, config, args } = ctx;
    const { dryRun } = args;

    // ── Escreva a lógica do pipeline aqui ─────────────────────────────────
    //
    // Padrão recomendado para pipeline com falha fast:
    //
    //   import { runPlugin } from '../_engine/runner.mjs';
    //
    //   const steps = [];
    //
    //   // Passo 1: check (falha fast se severity='error')
    //   const checkResult = await runPlugin('content', 'check', 'frontmatter', [], { jsonMode: false });
    //   steps.push(checkResult);
    //   if (checkResult.status === 'error') {
    //     log.error('Check falhou — abortando pipeline');
    //     return {
    //       ok: false,
    //       message: 'Pipeline abortado: check falhou',
    //       fix_hint: checkResult.results[0]?.fix_hint,
    //       details: [`${checkResult.domain} ${checkResult.action} ${checkResult.subcommand}: ${checkResult.results[0]?.message}`],
    //       steps,
    //     };
    //   }
    //
    //   // Passo 2: make
    //   if (!dryRun) {
    //     const makeResult = await runPlugin('build', 'make', 'sitemap', [], { jsonMode: false });
    //     steps.push(makeResult);
    //   } else {
    //     log.warn('[dry-run] make sitemap seria executado aqui');
    //   }
    //
    //   return {
    //     ok: true,
    //     dry_run: dryRun,
    //     message: `Pipeline concluído: ${steps.length} passo(s)`,
    //     steps,
    //   };

    // Placeholder — remover ao implementar
    if (dryRun) {
      log.warn('Modo --dry-run: pipeline não executado (template não implementado)');
    } else {
      log.info('Executando pipeline (template não implementado)');
    }

    return {
      ok: true,
      dry_run: dryRun,
      message: 'Run não implementado — substitua este template',
      details: [],
      open_questions: [],
      steps: [],
    };
  },
};

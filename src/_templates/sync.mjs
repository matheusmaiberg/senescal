/**
 * Template: sync.mjs
 *
 * API externa — lê ou escreve em APIs externas (GitHub, CMS, Analytics).
 *
 * IMPORTANTE: --dry-run é obrigatório como modo de simulação.
 * Sem --dry-run, o plugin executa a operação real.
 * Com --dry-run, descreve o que faria sem executar.
 *
 * Copiar para: scripts/src/<domain>/sync/<nome>.mjs
 * Comando resultante: prismanage <domain> sync <nome>
 *
 * Uso:
 *   cp scripts/src/_templates/sync.mjs scripts/src/github/sync/pr.mjs
 */

// import { get, post } from '#lib/http';

export default {
  // ── Metadados (obrigatórios) ────────────────────────────────────────────

  name: 'sync-nome',

  description: 'Descrição do que este sync faz com a API externa',

  when: ['manual'],

  supports_dry_run: true,

  // ── Execução ────────────────────────────────────────────────────────────

  /**
   * @param {object} ctx
   * @param {object} ctx.log
   * @param {object} ctx.paths
   * @param {object} ctx.config
   * @param {object} ctx.args       — { positional, flags, dryRun }
   *                                  args.dryRun === true → simular sem executar
   *
   * @returns {Promise<{
   *   ok: boolean,
   *   message?: string,
   *   fix_hint?: string|null,
   *   details?: string[],
   *   open_questions?: string[],
   *   dry_run?: boolean,
   * }>}
   */
  async run(ctx) {
    const { log, paths, config, args } = ctx;
    const { dryRun } = args;

    // ── Escreva a lógica de sincronização aqui ─────────────────────────────
    //
    // Padrão recomendado com --dry-run:
    //
    //   // 1. Colete dados locais
    //   const dados = await coletarDados(paths);
    //
    //   // 2. Descreva as ações a serem realizadas
    //   const acoes = calcularAcoes(dados);
    //   for (const acao of acoes) {
    //     log.info(`[dry-run: ${dryRun}] ${acao.descricao}`);
    //   }
    //
    //   if (dryRun) {
    //     log.warn('Modo --dry-run: nenhuma chamada de API realizada');
    //     return {
    //       ok: true,
    //       dry_run: true,
    //       message: `${acoes.length} ação(ões) seriam executadas`,
    //       details: acoes.map(a => a.descricao),
    //     };
    //   }
    //
    //   // 3. Executa as chamadas de API
    //   for (const acao of acoes) {
    //     await executarAcao(acao, config);
    //   }
    //
    //   return {
    //     ok: true,
    //     dry_run: false,
    //     message: `${acoes.length} ação(ões) executadas com sucesso`,
    //   };

    // Placeholder — remover ao implementar
    if (dryRun) {
      log.warn('Modo --dry-run: sync não executado (template não implementado)');
    } else {
      log.info('Executando sync (template não implementado)');
    }

    return {
      ok: true,
      dry_run: dryRun,
      message: 'Sync não implementado — substitua este template',
      details: [],
      open_questions: [],
    };
  },
};

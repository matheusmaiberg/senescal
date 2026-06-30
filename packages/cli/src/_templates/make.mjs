/**
 * Template: make.mjs
 *
 * Geração local — escreve arquivos localmente, zero rede.
 * Deve ser idempotente: rodar N vezes produz o mesmo resultado.
 *
 * Copiar para: scripts/src/<domain>/make/<nome>.mjs
 * Comando resultante: prismanage <domain> make <nome>
 *
 * Uso:
 *   cp scripts/src/_templates/make.mjs scripts/src/content/make/meu-gerador.mjs
 */

import { exists, writeText } from '#lib/fs';
// import { readYaml }         from '#lib/yaml';

export default {
  // ── Metadados (obrigatórios) ────────────────────────────────────────────

  name: 'make-nome',

  description: 'Descrição do que este gerador cria',

  when: ['manual'],

  // ── Execução ────────────────────────────────────────────────────────────

  /**
   * @param {object} ctx
   * @param {object} ctx.log
   * @param {object} ctx.paths      — { root, dist, content, scripts }
   * @param {object} ctx.config
   * @param {object} ctx.args       — { positional, flags, dryRun }
   *
   * @returns {Promise<{
   *   ok: boolean,
   *   result: 'created'|'exists'|'overwritten',
   *   path?: string,
   *   message?: string,
   *   details?: string[],
   *   open_questions?: string[],
   * }>}
   */
  async run(ctx) {
    const { log, paths, config, args } = ctx;

    // ── Escreva a lógica de geração aqui ──────────────────────────────────
    //
    // Padrão idempotente recomendado:
    //
    //   import nodePath from 'node:path';
    //   const outputPath = nodePath.join(paths.root, 'arquivo-gerado.txt');
    //   const fileExists = await exists(outputPath);
    //
    //   if (fileExists && !args.flags.overwrite) {
    //     log.info(`Arquivo já existe: ${outputPath}`);
    //     return { ok: true, result: 'exists', path: outputPath };
    //   }
    //
    //   const content = gerarConteudo(config);
    //   await writeText(outputPath, content);
    //
    //   const resultType = fileExists ? 'overwritten' : 'created';
    //   log.success(`Arquivo ${resultType}: ${outputPath}`);
    //
    //   return {
    //     ok: true,
    //     result: resultType,
    //     path: outputPath,
    //     message: `Arquivo ${resultType} com sucesso`,
    //   };

    // Placeholder — remover ao implementar
    log.info('Executando make (template não implementado)');
    return {
      ok: true,
      result: 'exists',
      message: 'Make não implementado — substitua este template',
      details: [],
      open_questions: [],
    };
  },
};

/**
 * Template: check.mjs
 *
 * Verificação read-only — nunca muta estado, escreve arquivo ou faz chamada de rede.
 * Sempre seguro rodar em qualquer contexto.
 *
 * Copiar para: scripts/src/<domain>/check/<nome>.mjs
 * Comando resultante: prismanage <domain> check <nome>
 *
 * Uso:
 *   cp scripts/src/_templates/check.mjs scripts/src/content/check/meu-check.mjs
 */

// Importar utilitários compartilhados via alias #lib/* (nunca caminho relativo)
// import { readJson, glob } from '#lib/fs';
// import { readYaml }       from '#lib/yaml';

export default {
  // ── Metadados (obrigatórios) ────────────────────────────────────────────

  /** Nome do plugin (snake-case, prefixo domain recomendado) */
  name: 'check-nome',

  /** Descrição curta para prismanage --list */
  description: 'Descrição do que este check verifica',

  /**
   * Severidade: 'error' paralisa pipelines run/, 'warn' apenas avisa.
   * Use 'error' quando a condição indica dado corrompido ou build quebrada.
   * Use 'warn' quando é recomendação de qualidade mas não bloqueia.
   */
  severity: 'error',

  /**
   * Quando este check deve rodar (para documentação e hooks futuros).
   * Valores possíveis: 'pre-commit', 'post-build', 'pre-deploy', 'manual', 'ci'
   */
  when: ['manual'],

  // ── Execução ────────────────────────────────────────────────────────────

  /**
   * Função principal do plugin.
   *
   * @param {object} ctx — contexto injetado pelo engine
   * @param {object} ctx.log        — { info, warn, error, debug }
   * @param {object} ctx.paths      — { root, dist, content, scripts }
   * @param {object} ctx.config     — conteúdo de .prismanage/config.json (ou manage.config.json legado)
   * @param {object} ctx.args       — { positional, flags, dryRun }
   *
   * @returns {Promise<{
   *   ok: boolean,
   *   message?: string,
   *   fix_hint?: string|null,
   *   details?: string[],
   *   open_questions?: string[],
   * }>}
   */
  async run(ctx) {
    const { log, paths, config, args } = ctx;

    // ── Escreva a lógica de verificação aqui ───────────────────────────────
    //
    // 1. Colete os dados (leia arquivos, analise estrutura)
    // 2. Verifique as condições
    // 3. Acumule problemas encontrados em arrays
    //
    // Exemplo:
    //   const files = await glob('**/*.mdx', { cwd: paths.content });
    //   const problems = [];
    //   const openQuestions = [];
    //
    //   for (const file of files) {
    //     // verificação...
    //     if (problemFound) problems.push(`${file}: descrição do problema`);
    //     if (caseUnclassified) openQuestions.push(`${file}: situação ambígua`);
    //   }
    //
    //   return {
    //     ok: problems.length === 0,
    //     message: problems.length > 0 ? `${problems.length} problema(s) encontrado(s)` : 'Tudo ok',
    //     fix_hint: 'Como corrigir os problemas encontrados',
    //     details: problems,
    //     open_questions: openQuestions,
    //   };

    // Placeholder — remover ao implementar
    log.info('Executando check (template não implementado)');
    return {
      ok: true,
      message: 'Check não implementado — substitua este template',
      fix_hint: null,
      details: [],
      open_questions: [],
    };
  },
};

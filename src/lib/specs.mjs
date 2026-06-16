/**
 * lib/specs.mjs — Config + helpers das specs de feature (docs/especificacoes/<feature>/).
 *
 * FONTE ÚNICA da convenção de specs = bloco `specs` em manage.config.json (lido via
 * ctx.config). Antes a convenção vivia espalhada em .conventions.yml dentro do vault;
 * centralizar aqui deixa o comportamento do prismanage config-driven e independente
 * por projeto (basta mudar o bloco `specs` noutro repo).
 *
 * Os templates do núcleo vivem em scripts/templates/specs/ — a IA preenche, não cria
 * a estrutura. Scaffolder: `prismanage docs make spec <feature>`.
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';

/** Defaults seguros — espelham scripts/templates/specs/ + o painel docs check prds. */
export const SPECS_DEFAULTS = {
  root: 'docs/especificacoes',
  anchor: 'prd.md',
  required_files: ['prd.md', 'ears.md', 'tasks.md', 'status.md', 'decisions.md', 'context.md'],
  optional_files: ['runbook.md'],
  status_enum: ['draft', 'not-started', 'in-progress', 'blocked', 'shipped', 'done'],
  required_frontmatter: ['feature', 'type', 'status', 'updated'],
  frontmatter_file: 'status.md',
  skip_dirs: ['_template'],
  stale_days: 60,
};

/**
 * Lê o bloco `specs` de manage.config.json (via ctx.config) mesclado com defaults.
 * Padrão idêntico a gitConfig/agentConfig.
 * @param {object} ctx
 * @returns {typeof SPECS_DEFAULTS}
 */
export function specsConfig(ctx) {
  return { ...SPECS_DEFAULTS, ...(ctx?.config?.specs ?? {}) };
}

/**
 * Acha as pastas-feature: qualquer diretório (recursivo) sob rootAbs que contenha o
 * arquivo-âncora. Pula skipDirs e ocultas. Retorna caminhos absolutos.
 * @param {string} rootAbs
 * @param {string} [anchor]
 * @param {string[]} [skipDirs]
 * @returns {string[]}
 */
export function findFeatureDirs(rootAbs, anchor = 'prd.md', skipDirs = []) {
  const skip = new Set(skipDirs);
  const out = [];
  const walk = (dir) => {
    let entries;
    try { entries = fsSync.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (entries.some((e) => e.isFile() && e.name === anchor)) out.push(dir);
    for (const e of entries) {
      if (e.isDirectory() && !skip.has(e.name) && !e.name.startsWith('.')) {
        walk(nodePath.join(dir, e.name));
      }
    }
  };
  walk(rootAbs);
  return out;
}

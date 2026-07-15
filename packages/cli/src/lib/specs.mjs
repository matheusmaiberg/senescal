/**
 * lib/specs.mjs — Config + helpers das specs de feature (docs/especificacoes/<feature>/).
 *
 * FONTE ÚNICA da convenção de specs = bloco `specs` em manage.config.json (lido via
 * ctx.config). Antes a convenção vivia espalhada em .conventions.yml dentro do vault;
 * centralizar aqui deixa o comportamento do prismanage config-driven e independente
 * por projeto (basta mudar o bloco `specs` noutro repo).
 *
 * Os templates do núcleo vivem em prismanage/templates/specs/ — a IA preenche, não cria
 * a estrutura. Scaffolder: `prismanage docs make spec <feature>`.
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';

/**
 * Extrai frontmatter YAML básico (campos escalares) de um markdown.
 * Exportada para leitura de prd.md/status.md por sync/spec-pr e outros.
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!mm) continue;
    let v = mm[2].trim().replace(/\s+#.*$/, '').trim();
    v = v.replace(/^["']|["']$/g, '');
    fm[mm[1]] = v;
  }
  return fm;
}

/** Defaults seguros — espelham prismanage/templates/specs/ + o painel docs check prds. */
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


/**
 * Resolve o diretório de feature (docs/especificacoes/<feature>/) a partir da
 * branch atual, número da issue ou nome da feature.
 *
 * Estratégia:
 *   1. frontmatter `branch:` do status.md bate com a branch atual
 *   2. frontmatter `issue:` do status.md bate com o issueNumber
 *   3. frontmatter `feature:` do status.md bate com featureName
 *   4. basename do diretório bate com featureName ou com último segmento da branch
 *
 * @param {object} ctx
 * @param {{ branch?: string, issueNumber?: number, featureName?: string }} opts
 * @returns {string | null} — caminho absoluto do diretório da feature
 */
export function resolveFeatureDir(ctx, { branch, issueNumber, featureName }) {
  const cfg = specsConfig(ctx);
  const root = nodePath.join(ctx.paths.root, cfg.root);
  if (!fsSync.existsSync(root)) return null;

  const dirs = findFeatureDirs(root, cfg.anchor, cfg.skip_dirs);
  const branchSlug = branch ? branch.split('/').pop() : null;
  const normalizedFeature = featureName ? String(featureName).trim() : null;

  for (const dir of dirs) {
    const statusPath = nodePath.join(dir, cfg.frontmatter_file);
    if (!fsSync.existsSync(statusPath)) continue;

    const fm = parseFrontmatter(fsSync.readFileSync(statusPath, 'utf8'));
    if (branch && fm.branch && String(fm.branch).trim() === branch) {
      return dir;
    }
    if (issueNumber != null && fm.issue && String(fm.issue) === String(issueNumber)) {
      return dir;
    }
    if (normalizedFeature && fm.feature && String(fm.feature).trim() === normalizedFeature) {
      return dir;
    }
  }

  for (const dir of dirs) {
    const base = nodePath.basename(dir);
    if (normalizedFeature && base === normalizedFeature) {
      return dir;
    }
    if (branchSlug && base === branchSlug) {
      return dir;
    }
  }

  return null;
}

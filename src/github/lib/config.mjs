/**
 * github/lib/config.mjs — Constantes e configuração do GitHub Projects
 *
 * Centraliza todos os IDs hardcoded do projeto GitHub Projects v2.
 * Lidos de variáveis de ambiente quando disponíveis.
 */

// ─── Repo / Projeto ──────────────────────────────────────────────────────────

export const PROJECT_NUMBER = Number(process.env.GITHUB_PROJECT_NUMBER ?? 4);
export const PROJECT_ID     = process.env.GITHUB_PROJECT_ID   ?? 'PVT_kwHOBxvlyc4BVHO_';
export const REPO_OWNER     = process.env.GITHUB_REPO_OWNER   ?? 'matheusmaiberg';
export const REPO_NAME      = process.env.GITHUB_REPO_NAME    ?? 'fimdatrilha.com.br';
export const REPO_ID        = process.env.GITHUB_REPO_ID      ?? 'R_kgDOSVO70g';

// ─── Field IDs (ProjectV2) ───────────────────────────────────────────────────

/** ID do campo Status (SingleSelect) */
export const STATUS_FIELD_ID    = 'PVTSSF_lAHOBxvlyc4BVHO_zhQlPJ0';

/** ID do campo Type (SingleSelect) */
export const TYPE_FIELD_ID      = 'PVTSSF_lAHOBxvlyc4BVHO_zhQlRKg';

/** ID do campo Start Date (Date) */
export const START_DATE_FIELD_ID = 'PVTF_lAHOBxvlyc4BVHO_zhQlRKs';

// ─── Status option IDs ───────────────────────────────────────────────────────

export const STATUS_OPTIONS = {
  backlog:     'backlog',
  in_progress: '150b4c4a',
  review:      'a6fcd18c',
  done:        '4afb546b',
};

// ─── Type option IDs ─────────────────────────────────────────────────────────

export const TYPE_OPTIONS = {
  feat:     '79ec9007',  // Feature
  fix:      'e6342b3d',  // Bug
  docs:     '06c051b7',  // Docs
  refactor: 'd9eb403c',  // Refactor
  perf:     '5d143a15',  // DevOps
  style:    '9da4b900',  // Design
  test:     '5d143a15',  // DevOps
  chore:    '5d143a15',  // DevOps
  seo:      'efbb42af',  // SEO
  content:  'c6a9b8af',  // Content
  data:     'c6a9b8af',  // Content
};

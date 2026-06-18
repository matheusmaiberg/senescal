/**
 * github/lib/config.mjs — Configuração do GitHub (repo + Projects v2).
 *
 * FONTE ÚNICA = scripts/manage.config.json (blocos `repo` e `githubProject`),
 * lida via lib/manage-config.mjs. Ordem de precedência: env > config > fallback.
 *
 * ⚠️ Os IDs de Project/field abaixo foram herdados do projeto ANTIGO
 * (matheusmaiberg/vemprailhadomel #4). Atualize-os no manage.config.json
 * (bloco githubProject) com `gh` autenticado (read:project) para o projeto real.
 */

import { loadManageConfig } from '#lib/manage-config';

const cfg  = loadManageConfig();
const repo = cfg.repo ?? {};
const proj = cfg.githubProject ?? {};

// ─── Repo / Projeto ──────────────────────────────────────────────────────────

export const REPO_OWNER     = process.env.GITHUB_REPO_OWNER    ?? repo.owner ?? 'groufy';
export const REPO_NAME      = process.env.GITHUB_REPO_NAME     ?? repo.name  ?? 'fimdatrilha.com.br';

export const PROJECT_NUMBER = Number(process.env.GITHUB_PROJECT_NUMBER ?? proj.number ?? 4);
export const PROJECT_ID     = process.env.GITHUB_PROJECT_ID    ?? proj.projectId ?? 'PVT_kwHOBxvlyc4BVHO_';
export const REPO_ID        = process.env.GITHUB_REPO_ID       ?? proj.repoId    ?? 'R_kgDOSVO70g';

// ─── Field IDs (ProjectV2) ───────────────────────────────────────────────────

/** ID do campo Status (SingleSelect) */
export const STATUS_FIELD_ID     = proj.statusFieldId    ?? 'PVTSSF_lAHOBxvlyc4BVHO_zhQlPJ0';

/** ID do campo Type (SingleSelect) */
export const TYPE_FIELD_ID       = proj.typeFieldId      ?? 'PVTSSF_lAHOBxvlyc4BVHO_zhQlRKg';

/** ID do campo Start Date (Date) */
export const START_DATE_FIELD_ID = proj.startDateFieldId ?? 'PVTF_lAHOBxvlyc4BVHO_zhQlRKs';

// ─── Status option IDs ───────────────────────────────────────────────────────

export const STATUS_OPTIONS = proj.statusOptions ?? {
  todo:        'todo',
  in_progress: 'in_progress',
  done:        'done',
};

// ─── Milestones ──────────────────────────────────────────────────────────────

/** Se true, bloqueia sync start e check milestone sem milestone ativo. Default false. */
export const REQUIRE_MILESTONE = proj.requireMilestone ?? false;

// ─── Type option IDs ─────────────────────────────────────────────────────────

export const TYPE_OPTIONS = proj.typeOptions ?? {};

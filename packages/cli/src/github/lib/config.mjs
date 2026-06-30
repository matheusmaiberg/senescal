/**
 * github/lib/config.mjs — Configuracao do GitHub (repo + Projects v2).
 *
 * FONTE UNICA = scripts/manage.config.json (blocos `repo` e `githubProject`),
 * lida via lib/manage-config.mjs. Ordem de precedencia: env > config.
 *
 * Nao mantemos fallbacks magicos de projeto antigo. Se o bloco githubProject
 * nao estiver preenchido, o CLI falha cedo com mensagem clara.
 */

import { loadManageConfig } from '#lib/manage-config';

const cfg  = loadManageConfig();
const repo = cfg.repo ?? {};
const proj = cfg.githubProject ?? {};

function requireConfig(key, value) {
  if (value === undefined || value === null || value === '') {
    throw new Error(
      `Configuracao GitHub ausente em manage.config.json: githubProject.${key}. ` +
      `Rode: prismanage setup check github`
    );
  }
  return value;
}

function requireRepo(key, value) {
  if (value === undefined || value === null || value === '') {
    throw new Error(
      `Configuracao GitHub ausente em manage.config.json: repo.${key}. ` +
      `Rode: prismanage setup check github`
    );
  }
  return value;
}

// ─── Repo / Projeto ──────────────────────────────────────────────────────────

export const REPO_OWNER     = process.env.GITHUB_REPO_OWNER    ?? requireRepo('owner', repo.owner);
export const REPO_NAME      = process.env.GITHUB_REPO_NAME     ?? requireRepo('name',  repo.name);

export const PROJECT_NUMBER = Number(process.env.GITHUB_PROJECT_NUMBER ?? requireConfig('number', proj.number));
export const PROJECT_ID     = process.env.GITHUB_PROJECT_ID    ?? requireConfig('projectId', proj.projectId);
export const REPO_ID        = process.env.GITHUB_REPO_ID       ?? requireConfig('repoId', proj.repoId);

// ─── Field IDs (ProjectV2) ───────────────────────────────────────────────────

/** ID do campo Status (SingleSelect) */
export const STATUS_FIELD_ID     = process.env.GITHUB_STATUS_FIELD_ID     ?? proj.statusFieldId;

/** ID do campo Type (SingleSelect) */
export const TYPE_FIELD_ID       = process.env.GITHUB_TYPE_FIELD_ID       ?? proj.typeFieldId;

/** ID do campo Start Date (Date) */
export const START_DATE_FIELD_ID = process.env.GITHUB_START_DATE_FIELD_ID ?? proj.startDateFieldId;

// ─── Status option IDs ───────────────────────────────────────────────────────

export const STATUS_OPTIONS = proj.statusOptions ?? {};

// Review nao existe no projeto? Usa In Progress como fallback para nao quebrar o fluxo.
if (!STATUS_OPTIONS.review && STATUS_OPTIONS.in_progress) {
  STATUS_OPTIONS.review = STATUS_OPTIONS.in_progress;
}

// ─── Milestones ──────────────────────────────────────────────────────────────

/** Se true, bloqueia sync start e check milestone sem milestone ativo. Default false. */
export const REQUIRE_MILESTONE = proj.requireMilestone ?? false;

// ─── Type option IDs ─────────────────────────────────────────────────────────

export const TYPE_OPTIONS = proj.typeOptions ?? {};

// ─── Custom field IDs (ProjectV2) ────────────────────────────────────────────

export const CUSTOM_FIELDS = proj.customFields ?? {};

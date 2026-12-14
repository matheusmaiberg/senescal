/**
 * github/lib/config.mjs — Configuracao do GitHub (repo + Projects v2).
 *
 * FONTE UNICA = .senescal/config.json (blocos `repo` e `githubProject`),
 * lida via lib/manage-config.mjs. Ordem de precedencia: env > config.
 *
 * Nao mantemos fallbacks magicos de projeto antigo. Se um campo obrigatorio
 * faltar, o CLI falha cedo com mensagem clara — mas a validacao e LAZY: nunca
 * lancamos em import-time. Um consumidor novo com o .senescal/config.json ainda
 * em branco (template) precisa conseguir importar este modulo para rodar
 * `senescal list`, `--help`, `setup check github`, etc. sem stack trace. O
 * throw acontece quando o valor faltante e REALMENTE consumido (via require*()),
 * nao quando o modulo carrega. [#475 — fixture sanitizado = template]
 */

import { loadManageConfig } from '#lib/manage-config';
import { ConfigError } from '#lib/errors';

const cfg  = loadManageConfig();
const repo = cfg.repo ?? {};
const proj = cfg.githubProject ?? {};

function isMissing(value) {
  return value === undefined || value === null || value === '';
}

/**
 * Predicado PURO não-lançante: retorna a primeira chave de repo faltante
 * ('owner' | 'name') ou null se ambas estão preenchidas. Reusa isMissing como
 * fonte única do que "vazio" significa. Diferente de assertRepoConfigured (que
 * LANÇA), este serve consumidores que retornam resultado estruturado.
 * @param {*} owner
 * @param {*} name
 * @returns {'owner'|'name'|null}
 */
export function repoConfigMissing(owner, name) {
  if (isMissing(owner)) return 'owner';
  if (isMissing(name)) return 'name';
  return null;
}

/**
 * Fail-loud LAZY para campos de githubProject: chame no ponto de uso (nao no
 * top-level do modulo). Lanca so quando o valor e realmente necessario e falta.
 * @param {string} key
 * @param {*} value
 * @returns {*}
 */
export function requireConfig(key, value) {
  if (isMissing(value)) {
    throw new ConfigError(
      `Configuracao GitHub ausente em .senescal/config.json: githubProject.${key}. ` +
      `Rode: senescal setup check github`,
      { fixHint: 'senescal setup check github' }
    );
  }
  return value;
}

/**
 * Fail-loud LAZY para campos de repo. Mesma semantica de requireConfig.
 * @param {string} key
 * @param {*} value
 * @returns {*}
 */
export function requireRepo(key, value) {
  if (isMissing(value)) {
    throw new ConfigError(
      `Configuracao GitHub ausente em .senescal/config.json: repo.${key}. ` +
      `Rode: senescal setup check github`,
      { fixHint: 'senescal setup check github' }
    );
  }
  return value;
}

/**
 * Guard fail-loud: owner e name DEVEM estar preenchidos antes de construir
 * qualquer URL REST. Evita requests silenciosos para /repos///...
 * Lanca com mensagem clara e instrucao de correcao.
 *
 * Chame no inicio de qualquer funcao que monte /repos/${OWNER}/${NAME}/.
 * Alternativa DRY: use repoPath(...segments) que aplica o guard e monta a URL.
 */
export function assertRepoConfigured() {
  requireRepo('owner', REPO_OWNER);
  requireRepo('name',  REPO_NAME);
}

/**
 * Monta um path REST relativo para o repo, aplicando o guard automaticamente.
 * Exemplo: repoPath('issues', 123) → 'repos/owner/name/issues/123'
 *
 * @param {...(string|number)} segments — segmentos do path após /repos/<owner>/<name>/
 * @returns {string}
 */
export function repoPath(...segments) {
  assertRepoConfigured();
  const base = `repos/${REPO_OWNER}/${REPO_NAME}`;
  return segments.length > 0 ? `${base}/${segments.join('/')}` : base;
}

// ─── Repo / Projeto ──────────────────────────────────────────────────────────
//
// Valores CRUS (env > config). Podem ser '' quando o config e um template ainda
// nao preenchido. NAO lancamos aqui — quem precisa de um valor obrigatorio deve
// passar por requireConfig/requireRepo (ou pela camada gh, que ja falha loud com
// a mensagem da API). Isso mantem o modulo importavel para o discovery/list.

export const REPO_OWNER     = process.env.GITHUB_REPO_OWNER    ?? repo.owner  ?? '';
export const REPO_NAME      = process.env.GITHUB_REPO_NAME     ?? repo.name   ?? '';

export const PROJECT_NUMBER = Number(process.env.GITHUB_PROJECT_NUMBER ?? proj.number ?? 0);
export const PROJECT_ID     = process.env.GITHUB_PROJECT_ID    ?? proj.projectId ?? '';
export const REPO_ID        = process.env.GITHUB_REPO_ID       ?? proj.repoId    ?? '';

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

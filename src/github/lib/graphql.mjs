/**
 * github/lib/graphql.mjs — Adaptadores GraphQL e helpers compartilhados
 *
 * Todas as funções de consulta/mutação no GitHub GraphQL API usadas pelos
 * plugins de github/sync/ e github/check/.
 *
 * Usa `gh api graphql` (autenticação via gh CLI).
 * Para sub-issues usa curl direto com o header GraphQL-Features.
 *
 * As funções de transporte (execGraphQL, execGraphQLSubIssues) estão em
 * ./transport/graphql.mjs — este módulo re-exporta para manter compatibilidade.
 *
 * As funções find* e listProjectItems são re-exportadas de lib/queries.mjs
 * (Camada 2) com IDs injetados do config — compatibilidade temporária.
 */

import { ghCli } from './sh.mjs';

import {
  PROJECT_ID,
  REPO_OWNER,
  REPO_NAME,
  REPO_ID,
  STATUS_FIELD_ID,
  TYPE_FIELD_ID,
  TYPE_OPTIONS,
} from './config.mjs';

import { execGraphQL, execGraphQLSubIssues } from './transport/graphql.mjs';
export { execGraphQL, execGraphQLSubIssues };

import {
  findDraftIssue as _findDraftIssue,
  findIssue as _findIssue,
  findIssueByNumber as _findIssueByNumber,
  findPR as _findPR,
  findIssueWithMetadata as _findIssueWithMetadata,
  listProjectItems as _listProjectItems,
} from './queries.mjs';

// ─── getProjectId ────────────────────────────────────────────────────────────

let _projectIdCache = null;

/**
 * Resolve o node-id do GitHub Project pelo TÍTULO (= REPO_NAME), via
 * `gh project list`. Cai no PROJECT_ID configurado se o lookup falhar
 * (ex.: token sem scope read:project → `gh auth refresh -s read:project`).
 * Cacheado por processo.
 *
 * @returns {string} node-id do ProjectV2
 */
export function getProjectId() {
  if (_projectIdCache) return _projectIdCache;
  try {
    const out = ghCli(['project', 'list', '--owner', REPO_OWNER, '--format', 'json'], { timeout: 15000 });
    const projects = JSON.parse(out)?.projects ?? [];
    const match = projects.find((p) => p.title === REPO_NAME);
    if (match?.id) {
      _projectIdCache = match.id;
      return _projectIdCache;
    }
  } catch {
    // token sem read:project ou projeto inacessível → usa o fallback do config
  }
  _projectIdCache = PROJECT_ID;
  return _projectIdCache;
}

// ─── find* e listProjectItems — re-exportados de lib/queries.mjs ─────────────
//
// Compatibilidade temporária: injeta IDs de config nas funções parametrizadas.
// Quando lib/github.mjs (facade) estiver pronto, estes wrappers serão removidos.

/**
 * Busca um DraftIssue no projeto pelo substring do título.
 * @param {string} titleQuery
 * @returns {{ itemId, draftId, title, body }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findDraftIssue(titleQuery) {
  return _findDraftIssue(getProjectId(), titleQuery);
}

/**
 * Busca um Issue no projeto pelo substring do título.
 * @param {string} titleQuery
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findIssue(titleQuery) {
  return _findIssue(getProjectId(), titleQuery);
}

/**
 * Busca um Issue no projeto pelo número exato.
 * @param {number} issueNumber
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se não encontrado
 */
export function findIssueByNumber(issueNumber) {
  return _findIssueByNumber(getProjectId(), issueNumber);
}

/**
 * Busca um PR aberto pelo substring do título.
 * @param {string} titleQuery
 * @returns {{ id, number, title, headRefName }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findPR(titleQuery) {
  return _findPR(REPO_OWNER, REPO_NAME, titleQuery);
}

// ─── moveToStatus ────────────────────────────────────────────────────────────

/**
 * Move um item do projeto para o status especificado.
 * @param {string} itemId
 * @param {string} optionId
 */
export function moveToStatus(itemId, optionId) {
  const query = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId
        itemId: $itemId
        fieldId: $fieldId
        value: { singleSelectOptionId: $optionId }
      }) {
        projectV2Item { id }
      }
    }
  `;
  return execGraphQL(query, { projectId: getProjectId(), itemId, fieldId: STATUS_FIELD_ID, optionId });
}

// ─── setDate ─────────────────────────────────────────────────────────────────

/**
 * Define um campo de data num item do projeto.
 * @param {string} itemId
 * @param {string} fieldId
 * @param {string} dateStr — formato YYYY-MM-DD
 */
export function setDate(itemId, fieldId, dateStr) {
  const query = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $date: Date!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId
        itemId: $itemId
        fieldId: $fieldId
        value: { date: $date }
      }) {
        projectV2Item { id }
      }
    }
  `;
  return execGraphQL(query, { projectId: getProjectId(), itemId, fieldId, date: dateStr });
}

// ─── setType ─────────────────────────────────────────────────────────────────

/**
 * Define o campo Type de um item do projeto.
 * @param {string} itemId
 * @param {string} optionId
 */
export function setType(itemId, optionId) {
  const query = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId
        itemId: $itemId
        fieldId: $fieldId
        value: { singleSelectOptionId: $optionId }
      }) {
        projectV2Item { id }
      }
    }
  `;
  return execGraphQL(query, { projectId: getProjectId(), itemId, fieldId: TYPE_FIELD_ID, optionId });
}

// ─── listProjectItems ────────────────────────────────────────────────────────

/**
 * Retorna todos os itens do projeto com título, número e status.
 * @returns {Array<{ title, number, status }>}
 */
export function listProjectItems() {
  return _listProjectItems(getProjectId());
}

// ─── findIssueWithMetadata ───────────────────────────────────────────────────

/**
 * Busca metadados completos de uma issue pelo número (REST API).
 * @param {number} issueNumber
 * @returns {{ body: string, labels: string[], assignees: string[] }}
 */
export function findIssueWithMetadata(issueNumber) {
  return _findIssueWithMetadata(REPO_OWNER, REPO_NAME, issueNumber);
}

// ─── resolveIssueOrDraft ─────────────────────────────────────────────────────

/**
 * Tenta encontrar um DraftIssue primeiro; se não achar, tenta Issue real.
 *
 * @param {string} titleQuery — substring do título
 * @returns {{ type: 'draft', itemId, draftId, title, body }
 *          |{ type: 'issue', itemId, issueId, number, title, url }}
 * @throws se nenhum dos dois for encontrado
 */
export function resolveIssueOrDraft(titleQuery) {
  try {
    const draft = findDraftIssue(titleQuery);
    return { type: 'draft', ...draft };
  } catch {
    // Não era DraftIssue — tenta Issue real
  }

  try {
    const issue = findIssue(titleQuery);
    return { type: 'issue', ...issue };
  } catch {
    throw new Error(`Nenhum DraftIssue ou Issue encontrado com título "${titleQuery}"`);
  }
}

// ─── requireToken ────────────────────────────────────────────────────────────

/**
 * Verifica se o token GitHub está disponível.
 * Lança erro amigável se não estiver.
 */
export function requireToken() {
  try {
    const token = ghCli(['auth', 'token'], { timeout: 5000 });
    if (!token) throw new Error('Token vazio');
    return token;
  } catch {
    throw new Error(
      'Token GitHub não disponível. Execute: gh auth login\n' +
      'Ou defina GITHUB_TOKEN no ambiente.'
    );
  }
}

/**
 * github/lib/github.mjs — Facade Camada 3 (barril com config injetada)
 *
 * Ponto de entrada único para todos os plugins (sync/*.mjs, check/*.mjs).
 * Re-exporta as funções de camada 2 com os IDs de config já preenchidos,
 * eliminando a necessidade de passar projectId/fieldId explicitamente.
 *
 * Dependências atuais:
 *   - lib/graphql.mjs   — implementação consolidada (camada 2 provisória)
 *   - lib/mutations.mjs — addItemToProject / updateDraftIssueBody (issue #253)
 *
 * Quando as issues #227–#229 forem implementadas:
 *   - lib/auth.mjs     — substituirá requireToken / getProjectId
 *   - lib/queries.mjs  — substituirá find* / listProjectItems
 *   - lib/mutations.mjs — substituirá moveToStatus / setDate / setType
 *
 * Plugins NUNCA devem importar de graphql.mjs diretamente — usar este módulo.
 *
 * PRD: docs/especificacoes/github-sync-refactor/prd.md (Camada 3, passo 14)
 */

import { PROJECT_ID } from './config.mjs';
import {
  addItemToProject as _addItemToProject,
  updateDraftIssueBody as _updateDraftIssueBody,
} from './mutations.mjs';

export {
  // ── Auth / bootstrap ──────────────────────────────────────────────────────
  requireToken,
  getProjectId,
} from './auth.mjs';

export {
  // ── Transporte GraphQL ────────────────────────────────────────────────────
  execGraphQL,
  execGraphQLSubIssues,

  // ── Queries de leitura ────────────────────────────────────────────────────
  findDraftIssue,
  findIssue,
  findIssueByNumber,
  findIssueWithMetadata,
  findPR,
  listProjectItems,
  resolveIssueOrDraft,

  // ── Mutations de escrita ──────────────────────────────────────────────────
  moveToStatus,
  setDate,
  setType,
} from './graphql.mjs';

// ── Mutations de escrita (mutations.mjs) ──────────────────────────────────────

/**
 * Adiciona uma issue/PR ao projeto configurado.
 * Injeta PROJECT_ID de config.mjs automaticamente.
 *
 * @param {string} contentId — node-id da issue ou PR
 * @returns {{ ok: boolean, data?: { itemId: string }, error?: string }}
 */
export function addItemToProject(contentId) {
  return _addItemToProject(PROJECT_ID, contentId);
}

/**
 * Atualiza o body de um DraftIssue no projeto.
 *
 * @param {string} draftId — node-id do DraftIssue
 * @param {string} body    — novo conteúdo markdown
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export function updateDraftIssueBody(draftId, body) {
  return _updateDraftIssueBody(draftId, body);
}

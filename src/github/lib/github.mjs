/**
 * github/lib/github.mjs — Facade Camada 3 (barril com config injetada)
 *
 * Ponto de entrada único para todos os plugins (sync/*.mjs, check/*.mjs).
 * Re-exporta as funções de camada 2 com os IDs de config já preenchidos,
 * eliminando a necessidade de passar projectId/fieldId explicitamente.
 *
 * Dependências atuais:
 *   - lib/graphql.mjs  — implementação consolidada (camada 2 provisória)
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

/**
 * github/lib/github.mjs — Facade Camada 3 (barril com config injetada)
 *
 * Ponto de entrada único para todos os plugins (sync/*.mjs, check/*.mjs).
 * Re-exporta as funções de camada 2 com os IDs de config já preenchidos,
 * eliminando a necessidade de passar projectId/fieldId explicitamente.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * DIAGRAMA DE CAMADAS
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  Node built-ins (child_process, fs, os, path)
 *          │
 *          ▼
 *  ┌─────────────────────────────────────────────────────┐
 *  │  CAMADA 0: zero deps internas                       │
 *  │  lib/text.mjs    lib/config.mjs    lib/git.mjs      │
 *  └──────────────────────────┬──────────────────────────┘
 *                             │
 *                             ▼
 *  ┌─────────────────────────────────────────────────────┐
 *  │  CAMADA 1: transporte puro                          │
 *  │  lib/sh.mjs                                         │
 *  │  lib/transport/graphql.mjs  ◄── sh.mjs              │
 *  └──────────────────────────┬──────────────────────────┘
 *                             │
 *                             ▼
 *  ┌─────────────────────────────────────────────────────┐
 *  │  CAMADA 2: domínio                                  │
 *  │  lib/auth.mjs      ◄── sh.mjs                       │
 *  │  lib/queries.mjs   ◄── transport/graphql.mjs        │
 *  │  lib/mutations.mjs ◄── transport/graphql.mjs        │
 *  └──────────────────────────┬──────────────────────────┘
 *                             │
 *                             ▼
 *  ┌─────────────────────────────────────────────────────┐
 *  │  CAMADA 3: facade  ◄── ESTE ARQUIVO                 │
 *  │  lib/github.mjs  ◄── auth + queries + mutations     │
 *  │                  ◄── config.mjs (injeta IDs)        │
 *  └──────────┬──────────────────────────┬───────────────┘
 *             │                          │
 *             ▼                          ▼
 *  ┌──────────────────┐        ┌──────────────────────┐
 *  │  CAMADA 4        │        │  CAMADA 4             │
 *  │  sync/*.mjs      │        │  check/*.mjs          │
 *  │  ◄── github.mjs  │        │  ◄── github.mjs       │
 *  │  ◄── git.mjs     │        │  ◄── git.mjs          │
 *  │  ◄── text.mjs    │        └──────────────────────┘
 *  └──────────────────┘
 *
 * REGRA: plugins (sync/*.mjs e check/*.mjs) importam SOMENTE deste arquivo.
 * Nunca importe de lib/auth.mjs, lib/queries.mjs, lib/mutations.mjs,
 * lib/transport/graphql.mjs ou lib/graphql.mjs diretamente nos plugins.
 *
 * PRD: docs/especificacoes/github-sync-refactor/prd.md (Camada 3)
 * ─────────────────────────────────────────────────────────────────────────────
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

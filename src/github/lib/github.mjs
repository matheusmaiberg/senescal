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

import {
  PROJECT_ID,
  REPO_OWNER,
  REPO_NAME,
  STATUS_FIELD_ID,
  TYPE_FIELD_ID,
} from './config.mjs';

import { memoizeSync, memoizeAsync } from '#lib/cache';

import { getProjectId as _getProjectId } from './auth.mjs';

import {
  findDraftIssue as _findDraftIssue,
  findIssue as _findIssue,
  findIssueByNumber as _findIssueByNumber,
  findPR as _findPR,
  findIssueWithMetadata as _findIssueWithMetadata,
  listProjectItems as _listProjectItems,
  listProjectItemsAsync as _listProjectItemsAsync,
} from './queries.mjs';

import {
  moveToStatus as _moveToStatus,
  setDate as _setDate,
  setType as _setType,
  addItemToProject as _addItemToProject,
} from './mutations.mjs';

export { execGraphQL, execGraphQLSubIssues } from './transport/graphql.mjs';

export { requireToken } from './auth.mjs';

export { withRetry, updateDraftIssueBody } from './mutations.mjs';

// ─── getProjectId ─────────────────────────────────────────────────────────────

/**
 * Resolve o node-id do GitHub Project (delegado para auth.mjs com config injetado).
 * @returns {string} node-id do ProjectV2
 */
export const getProjectId = memoizeSync(function getProjectId() {
  return _getProjectId(REPO_OWNER, REPO_NAME, PROJECT_ID);
}, { ttlMs: 300000 });

// ─── Queries de leitura — com projectId/repo injetados de config.mjs ──────────

/**
 * Busca um DraftIssue no projeto pelo substring do título.
 * @param {string} titleQuery — substring do título (case-insensitive)
 * @returns {{ itemId, draftId, title, body }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findDraftIssue(titleQuery) {
  return _findDraftIssue(getProjectId(), titleQuery);
}

/**
 * Busca um Issue no projeto pelo substring do título.
 * @param {string} titleQuery — substring do título (case-insensitive)
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findIssue(titleQuery) {
  return _findIssue(getProjectId(), titleQuery);
}

/**
 * Busca um Issue no projeto pelo número exato.
 * @param {number} issueNumber — número da issue
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se não encontrado
 */
export function findIssueByNumber(issueNumber) {
  return _findIssueByNumber(getProjectId(), issueNumber);
}

/**
 * Busca um PR aberto pelo substring do título.
 * @param {string} titleQuery — substring do título (case-insensitive)
 * @returns {{ id, number, title, headRefName }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findPR(titleQuery) {
  return _findPR(REPO_OWNER, REPO_NAME, titleQuery);
}

/**
 * Busca metadados completos de uma issue pelo número (REST API).
 * @param {number} issueNumber — número da issue
 * @returns {{ body: string, labels: string[], assignees: string[] }}
 */
export function findIssueWithMetadata(issueNumber) {
  return _findIssueWithMetadata(REPO_OWNER, REPO_NAME, issueNumber);
}

/**
 * Retorna todos os itens do projeto com título, número e status.
 * @returns {Array<{ title, number, status }>}
 */
export const listProjectItems = memoizeSync(function listProjectItems() {
  return _listProjectItems(getProjectId());
}, { ttlMs: 60000 });

/**
 * Retorna todos os itens do projeto com título, número e status (assíncrono).
 * @returns {Promise<Array<{ title, number, status }>>}
 */
export const listProjectItemsAsync = memoizeAsync(function listProjectItemsAsync() {
  return _listProjectItemsAsync(getProjectId());
}, { ttlMs: 60000 });

// ─── resolveIssueOrDraft ──────────────────────────────────────────────────────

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

// ─── Mutations de escrita — com projectId/fieldId injetados de config.mjs ─────

/**
 * Move um item do projeto para o status especificado.
 * @param {string} itemId
 * @param {string} optionId
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export function moveToStatus(itemId, optionId) {
  return _moveToStatus(getProjectId(), itemId, STATUS_FIELD_ID, optionId);
}

/**
 * Define um campo de data num item do projeto.
 * @param {string} itemId
 * @param {string} fieldId
 * @param {string} dateStr — formato YYYY-MM-DD
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export function setDate(itemId, fieldId, dateStr) {
  return _setDate(getProjectId(), itemId, fieldId, dateStr);
}

/**
 * Define o campo Type de um item do projeto.
 * @param {string} itemId
 * @param {string} optionId
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export function setType(itemId, optionId) {
  return _setType(getProjectId(), itemId, TYPE_FIELD_ID, optionId);
}

/**
 * Adiciona uma issue (ou PR) ao projeto via GraphQL.
 * @param {string} contentId — node-id da issue ou PR
 * @returns {{ ok: boolean, data?: { itemId: string }, error?: string }}
 */
export function addItemToProject(contentId) {
  return _addItemToProject(getProjectId(), contentId);
}

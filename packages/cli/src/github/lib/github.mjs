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
  CUSTOM_FIELDS,
} from './config.mjs';

import { memoizeSync, memoizeAsync } from '#lib/cache';

import { getProjectId as _getProjectId, getProjectIdAsync as _getProjectIdAsync } from './auth.mjs';

import {
  findDraftIssue as _findDraftIssue,
  findIssue as _findIssue,
  findIssueByNumber as _findIssueByNumber,
  findRepoIssueByNumber as _findRepoIssueByNumber,
  findRepoIssueByNumberREST as _findRepoIssueByNumberREST,
  findRepoIssueByTitle as _findRepoIssueByTitle,
  findPR as _findPR,
  findProjectItemForPR as _findProjectItemForPR,
  findProjectItemForIssue as _findProjectItemForIssue,
  findIssueProjectItem as _findIssueProjectItem,
  findIssueWithMetadata as _findIssueWithMetadata,
  findIssueOrDraftByTitle as _findIssueOrDraftByTitle,
  batchGetIssueStates as _batchGetIssueStates,
  batchGetIssueInfos as _batchGetIssueInfos,
  listProjectItems as _listProjectItems,
  listProjectItemsAsync as _listProjectItemsAsync,
} from './queries.mjs';

import {
  moveToStatus as _moveToStatus,
  setDate as _setDate,
  setType as _setType,
  addItemToProject as _addItemToProject,
  setSingleSelectField as _setSingleSelectField,
  setTextField as _setTextField,
  setNumberField as _setNumberField,
} from './mutations.mjs';

export { execGraphQL, execGraphQLSubIssues, execGraphQLAsync, execREST, execRESTAsync, parseLinkNext } from './transport/graphql.mjs';

export { requireToken } from './auth.mjs';

// ─── Playbook determinístico (parsing puro re-exportado; REST com repo injetado) ─

export {
  parseDependsOn,
  parseGatesBlock,
  validatePlaybook,
  parseEarsIds,
  expandEarsRanges,
  topoSort,
  extractSection,
  REQUIRED_PLAYBOOK_SECTIONS,
  PIPELINE_STATES,
  pipelineStateOf,
} from './playbook.mjs';

import {
  listMilestoneIssues as _listMilestoneIssues,
  getIssueState as _getIssueState,
  getNativeBlockedBy as _getNativeBlockedBy,
  getNativeBlockedByAsync as _getNativeBlockedByAsync,
  addNativeBlockedBy as _addNativeBlockedBy,
  setPipelineState as _setPipelineState,
  clearPipelineState as _clearPipelineState,
} from './playbook.mjs';

export function setPipelineState(issueNumber, state) {
  return _setPipelineState(REPO_OWNER, REPO_NAME, issueNumber, state);
}

export function clearPipelineState(issueNumber) {
  return _clearPipelineState(REPO_OWNER, REPO_NAME, issueNumber);
}

export function listMilestoneIssues(milestoneNumber, opts) {
  return _listMilestoneIssues(REPO_OWNER, REPO_NAME, milestoneNumber, opts);
}

export function getIssueState(issueNumber) {
  return _getIssueState(REPO_OWNER, REPO_NAME, issueNumber);
}

export function getNativeBlockedBy(issueNumber) {
  return _getNativeBlockedBy(REPO_OWNER, REPO_NAME, issueNumber);
}

/**
 * Versão assíncrona — permite paralelismo via Promise.all em check queue.
 * @param {number} issueNumber
 * @returns {Promise<Array<{ number: number, state: string }>>}
 */
export function getNativeBlockedByAsync(issueNumber) {
  return _getNativeBlockedByAsync(REPO_OWNER, REPO_NAME, issueNumber);
}

export function addNativeBlockedBy(issueNumber, blockingIssueId) {
  return _addNativeBlockedBy(REPO_OWNER, REPO_NAME, issueNumber, blockingIssueId);
}

/**
 * Busca estado de múltiplas issues em uma única query GraphQL aliased.
 * Usado pelo check/queue para resolver bloqueadores fora do milestone sem N spawns.
 *
 * @param {number[]} issueNumbers
 * @returns {Map<number, string>} número → 'open'|'closed'|'unknown'
 */
export function batchGetIssueStates(issueNumbers) {
  return _batchGetIssueStates(REPO_OWNER, REPO_NAME, issueNumbers);
}

/**
 * Busca estado E título de múltiplas issues em uma única query GraphQL aliased.
 * Mesmo custo de rede de batchGetIssueStates (1 round-trip); usado onde o
 * título dos bloqueadores é necessário além do estado (issue #31).
 *
 * @param {number[]} issueNumbers
 * @returns {Map<number, { state: string, title: string|null }>}
 */
export function batchGetIssueInfos(issueNumbers) {
  return _batchGetIssueInfos(REPO_OWNER, REPO_NAME, issueNumbers);
}

export { withRetry, updateDraftIssueBody } from './mutations.mjs';

// ─── Actors (mapa papel→modelo, com override de config) ──────────────────────

import { ACTORS as _ACTORS_DEFAULT, renderActor as _renderActor } from './actors.mjs';
import { loadManageConfig } from '#lib/manage-config';

export { ACTORS as ACTORS_DEFAULT } from './actors.mjs';

/**
 * Retorna o mapa de atores efetivo: ACTORS default mesclado com `journal.actors`
 * do manage.config.json (spread shallow — papel desconhecido fora do default é
 * aceito se vier da config, pois é extensão intencional do usuário).
 *
 * @returns {Readonly<Record<string, string|null>>}
 */
export function resolveActors() {
  const cfg = loadManageConfig();
  const overrides = cfg.journal?.actors ?? {};
  return Object.freeze({ ..._ACTORS_DEFAULT, ...overrides });
}

/**
 * Renderiza um label de ator usando o mapa efetivo (default + config).
 * Lança Error fail-loud se o papel não for reconhecido.
 *
 * @param {string} role
 * @returns {string}
 */
export function renderActor(role) {
  return _renderActor(role, resolveActors());
}

// ─── Personas (mapa papel→identidade real, com override de config) ────────────
//
// Análogo a Actors acima, mas para identidade GitHub REALISTA (nome, cargo,
// voz, conta própria) em vez do rótulo técnico "papel · modelo". O núcleo nunca
// conhece nomes reais — PERSONAS_DEFAULT é sempre {} (ver lib/personas.mjs).
// Sem persona configurada para um papel, todo resolver aqui cai no
// comportamento equivalente de Actors (renderActor) ou em `null`/token ausente
// — isso é o que garante backward-compat total com projetos que não usam persona.

import {
  PERSONAS_DEFAULT as _PERSONAS_DEFAULT,
  getPersona as _getPersona,
  renderPersonaLabel as _renderPersonaLabel,
  validatePersona,
} from '#lib/personas';

import { resolvePersonasSource } from '#lib/agents-registry';

export { PERSONAS_DEFAULT, validatePersona } from '#lib/personas';

/**
 * Mapa de personas efetivo: PERSONAS_DEFAULT ({}) mesclado com a fonte de
 * personas resolvida (TG-02, issue #173): `.prismanage/agents.json`
 * (versionado, primário) com fallback para `agents.personas` de
 * `.prismanage/config.json` (legado, emite warning de depreciação) — ver
 * lib/agents-registry.mjs para a precedência completa.
 * @returns {Readonly<Record<string, object>>}
 */
export function resolvePersonas() {
  const cfg = loadManageConfig();
  const { personas } = resolvePersonasSource(cfg);
  return Object.freeze({ ..._PERSONAS_DEFAULT, ...personas });
}

/**
 * @param {string} role
 * @returns {object|null}
 */
export function getPersonaForRole(role) {
  return _getPersona(role, resolvePersonas());
}

/**
 * "Nome (Cargo)" da persona do papel, ou `null` se não configurada — o caller
 * decide o fallback (tipicamente renderActor(role)).
 * @param {string} role
 * @returns {string|null}
 */
export function renderPersonaLabel(role) {
  return _renderPersonaLabel(role, resolvePersonas());
}

/**
 * Resolve o token PAT da persona de um papel via env var (nunca lido de config).
 * `null` = sem persona configurada OU persona leve (só nome, ± title/voice/githubLogin) —
 * o caller deve usar requireToken() (identidade única do `gh auth login`).
 *
 * @param {string} role
 * @returns {string|null}
 * @throws {Error} se a persona existe mas a env var está vazia/ausente — fail-loud:
 *   evita postar silenciosamente com a identidade do dono quando a intenção era
 *   postar como a persona.
 */
export function resolvePersonaToken(role) {
  const persona = getPersonaForRole(role);
  if (!persona) return null;
  validatePersona(role, persona);
  if (!persona.tokenEnv) return null; // persona leve: assina pelo nome, posta com a sessão `gh auth` do dono
  const token = process.env[persona.tokenEnv];
  if (!token) {
    throw new Error(
      `Persona "${role}" (${persona.name}) configurada, mas a env var "${persona.tokenEnv}" ` +
      `está vazia/ausente. Defina-a antes de postar como esta persona.`,
    );
  }
  return token;
}

/**
 * Resolve tudo que um plugin de comentário precisa pra "postar como <role>":
 * assinatura textual (nome real ou rótulo técnico) + opts de spawn com override
 * de identidade (GH_TOKEN só no processo filho, via sh()/ghCli()).
 *
 * Sem persona configurada: signature = renderActor(role) e shOpts = {} —
 * comportamento idêntico a hoje (posta com a sessão `gh auth login` do dono).
 *
 * @param {string} role
 * @returns {{ signature: string, shOpts: { env?: { GH_TOKEN: string } } }}
 */
export function resolveCommentIdentity(role) {
  const signature = renderPersonaLabel(role) ?? renderActor(role);
  const token = resolvePersonaToken(role);
  return { signature, shOpts: token ? { env: { GH_TOKEN: token } } : {} };
}

// ─── Journal (diário de implementação por issue) ──────────────────────────────

import {
  appendJournalEntry as _appendJournalEntry,
  renderJournalEntry,
  hasJournalMarker,
  isLastEntryDuplicate,
  parsePaginatedSlurp,
  checkJournalBodyLength,
  listIssueComments as _listIssueComments,
  createIssueComment as _createIssueComment,
  patchIssueComment as _patchIssueComment,
  getIssueComment as _getIssueComment,
  JOURNAL_MARKER,
  JOURNAL_HEADER,
} from './journal.mjs';

export {
  renderJournalEntry,
  hasJournalMarker,
  isLastEntryDuplicate,
  parsePaginatedSlurp,
  checkJournalBodyLength,
  JOURNAL_MARKER,
  JOURNAL_HEADER,
};

import { ghCli } from './sh.mjs';

/**
 * Obtém o login do usuário autenticado via gh api (cache simples de módulo).
 * Nota: requireToken() (camada 2) já cacheia o token por processo; este cache
 * evita um spawn adicional de `gh api user` — os dois pontos de cache são
 * independentes e atendem necessidades distintas (token vs login).
 */
let _cachedLogin = null;
function getAuthenticatedLogin() {
  if (_cachedLogin) return _cachedLogin;
  _cachedLogin = ghCli(['api', 'user', '-q', '.login']);
  return _cachedLogin;
}

/**
 * Busca ou cria o comentário-diário de uma issue e acrescenta a entrada.
 * O login do usuário autenticado é resolvido aqui e injetado na camada 2.
 *
 * @param {number} issueNumber
 * @param {{ date: string, stage: string, text: string, actor?: string }} entry
 *   actor: string renderizado opcional — resultado de renderActor(role)
 * @returns {{ result: 'created'|'appended'|'skipped', commentId?: number, url?: string }}
 */
export function appendJournalEntry(issueNumber, entry) {
  const login = getAuthenticatedLogin();
  return _appendJournalEntry(REPO_OWNER, REPO_NAME, issueNumber, entry, login);
}

/**
 * Lista comentários de uma issue (wrapper de camada 3 com repo injetado).
 * @param {number} issueNumber
 * @param {{ shOpts?: { env?: NodeJS.ProcessEnv } }} [opts] — shOpts = override de
 *   identidade (ex.: resolveCommentIdentity(role).shOpts). Omitido = sessão de hoje.
 * @returns {Array<{ id: number, body: string, user: { login: string } }>}
 */
export function listIssueComments(issueNumber, opts = {}) {
  return _listIssueComments(REPO_OWNER, REPO_NAME, issueNumber, opts.shOpts ?? {});
}

/**
 * Cria um comentário standalone em uma issue (wrapper de camada 3 com repo injetado).
 * @param {number} issueNumber
 * @param {string} body
 * @param {{ shOpts?: { env?: NodeJS.ProcessEnv } }} [opts]
 * @returns {{ id: number, html_url: string }}
 */
export function createIssueComment(issueNumber, body, opts = {}) {
  return _createIssueComment(REPO_OWNER, REPO_NAME, issueNumber, body, opts.shOpts ?? {});
}

/**
 * Atualiza (PATCH) um comentário existente (wrapper de camada 3 com repo injetado).
 * @param {number} commentId
 * @param {string} newBody
 * @param {{ shOpts?: { env?: NodeJS.ProcessEnv } }} [opts]
 * @returns {{ id: number, html_url: string }}
 */
export function patchIssueComment(commentId, newBody, opts = {}) {
  return _patchIssueComment(REPO_OWNER, REPO_NAME, commentId, newBody, opts.shOpts ?? {});
}

/**
 * Busca UM comentário pelo id (wrapper de camada 3 com repo injetado — GET barato,
 * o primitivo de re-fetch do contrato de concorrência TG-03/CTX-006).
 * @param {number} commentId
 * @param {{ shOpts?: { env?: NodeJS.ProcessEnv } }} [opts]
 * @returns {{ id: number, body: string, user: { login: string } }}
 */
export function getIssueComment(commentId, opts = {}) {
  return _getIssueComment(REPO_OWNER, REPO_NAME, commentId, opts.shOpts ?? {});
}

// ─── getProjectId ─────────────────────────────────────────────────────────────

/**
 * Resolve o node-id do GitHub Project (delegado para auth.mjs com config injetado).
 * @returns {string} node-id do ProjectV2
 */
export const getProjectId = memoizeSync(function getProjectId() {
  return _getProjectId(REPO_OWNER, REPO_NAME, PROJECT_ID);
}, { ttlMs: 300000 });

/**
 * Variante assíncrona — não bloqueia o event loop, permite paralelismo real
 * em Promise.allSettled quando executada junto com outras chamadas async.
 * Compartilha o mesmo cache interno de auth.mjs que getProjectId().
 * @returns {Promise<string>} node-id do ProjectV2
 */
export async function getProjectIdAsync() {
  return _getProjectIdAsync(REPO_OWNER, REPO_NAME, PROJECT_ID);
}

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
 * Resolve uma referência de issue de forma determinística:
 *   - `"15"` ou `"#15"` → busca por número direto no repositório (uma query)
 *   - substring de título → tenta o Projects board; fallback: issues abertas do repo
 *
 * O board tem precedência no caso de título porque fornece `itemId` (necessário
 * para mover status no projeto), mas issues fora do board também são resolvidas
 * (`itemId: null`, `source: 'repo'`).
 *
 * CAMINHO NUMÉRICO — degradação graceful sem `read:project`:
 * A query GraphQL `findIssueProjectItem` toca `issue.projectItems`, que exige o
 * escopo `read:project` (ou `project`). Tokens sem esse escopo recebem
 * `INSUFFICIENT_SCOPES` já na resolução da issue, derrubando `sync state <n>`,
 * `check gates <n>`, etc. antes de qualquer efeito útil. O board-mirror
 * (`ensureProjectItemForIssue`) já degrada graceful nesse caso; esta função
 * faz o mesmo: falha da query de project → fallback REST
 * (`GET repos/:o/:r/issues/:n`, só precisa de `repo`), retornando o contrato
 * off-board `{ itemId: null, source: 'repo' }`. Se a issue realmente não
 * existir, o REST lança "não encontrada" — o erro não é engolido.
 *
 * @param {string|number} ref — número (`15`, `"#15"`) ou substring do título
 * @param {{ findProjectItem?: (n:number)=>any, findRepoIssueREST?: (n:number)=>any }} [_deps]
 *   Seam de teste: injeta as funções de lookup (defaults chamam a camada 2 real).
 *   Callers de produção não passam `_deps`.
 * @returns {{ itemId: string|null, issueId, number, title, url, source: 'project'|'repo' }}
 * @throws se não encontrada (ou ambígua, no caso de título)
 */
export function resolveIssueRef(ref, _deps = {}) {
  const findProjectItem = _deps.findProjectItem
    ?? ((n) => _findIssueProjectItem(REPO_OWNER, REPO_NAME, n, getProjectId()));
  const findRepoIssueREST = _deps.findRepoIssueREST
    ?? ((n) => _findRepoIssueByNumberREST(REPO_OWNER, REPO_NAME, n));

  const raw = String(ref).trim();
  const numeric = raw.replace(/^#/, '');

  if (/^\d+$/.test(numeric)) {
    const number = Number(numeric);
    // findIssueProjectItem: 1 query (caminho reverso) em vez de 2 tentativas
    // (paginar board + fallback repo). Retorna itemId=null se a issue existe
    // mas não está no board; retorna null se a issue não existe no repositório.
    let found = null;
    try {
      found = findProjectItem(number);
    } catch {
      // Sem `read:project` (INSUFFICIENT_SCOPES) — ou, defensivamente, qualquer
      // falha da query de project — degrada para REST (só precisa de `repo`).
      // O REST lança "não encontrada" se a issue não existir; o erro é surfado,
      // não engolido. Retorna o contrato off-board (itemId=null, source='repo').
      const rest = findRepoIssueREST(number);
      return {
        itemId: null,
        issueId: rest.issueId,
        number: rest.number,
        title: rest.title,
        url: rest.url,
        source: 'repo',
      };
    }
    if (!found) {
      throw new Error(`Issue #${number} não encontrada em ${REPO_OWNER}/${REPO_NAME}`);
    }
    return {
      itemId: found.itemId,
      issueId: found.issueId,
      number: found.number,
      title: found.title,
      url: found.url,
      source: found.itemId ? 'project' : 'repo',
    };
  }

  try {
    return { ...findIssue(raw), source: 'project' };
  } catch {
    return { ..._findRepoIssueByTitle(REPO_OWNER, REPO_NAME, raw), source: 'repo' };
  }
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
 * Busca o item de um PR no projeto pelo numero.
 * @param {number} prNumber
 * @returns {{ itemId, prId, number, title, url }}
 */
export function findProjectItemForPR(prNumber) {
  return _findProjectItemForPR(getProjectId(), prNumber);
}

/**
 * Busca o item de uma Issue no projeto pelo numero.
 * @param {number} issueNumber
 * @returns {{ itemId, issueId, number, title, url }}
 */
export function findProjectItemForIssue(issueNumber) {
  return _findProjectItemForIssue(getProjectId(), issueNumber);
}

/**
 * Get-or-add: garante que a issue está no board e retorna seu itemId.
 *
 * Usa `repository.issue(number).projectItems` — 1 query GraphQL no caminho
 * comum (item já no board); 2 spawns no caminho de adição (query + mutation).
 * Substitui o padrão findProjectItemForIssue/catch+addItemToProject espalhado
 * pelos callers.
 *
 * @param {number} issueNumber — número da issue
 * @returns {Promise<{ itemId: string, issueId: string, number: number, title: string, url: string }>}
 * @throws {Error} se a issue não for encontrada no repositório ou se addItemToProject falhar
 */
export async function ensureProjectItemForIssue(issueNumber) {
  const projectId = getProjectId();
  const found = _findIssueProjectItem(REPO_OWNER, REPO_NAME, issueNumber, projectId);

  if (!found) {
    throw new Error(`Issue #${issueNumber} não encontrada no repositório ${REPO_OWNER}/${REPO_NAME}`);
  }

  if (found.itemId) {
    // Item já está no board — 1 spawn apenas (a query acima)
    return { itemId: found.itemId, issueId: found.issueId, number: found.number, title: found.title, url: found.url };
  }

  // Issue existe mas não está no board — adiciona via mutation
  const addResult = await _addItemToProject(projectId, found.issueId);
  if (!addResult.ok || !addResult.data?.itemId) {
    throw new Error(`Falha ao adicionar issue #${issueNumber} ao projeto: ${addResult.error ?? 'itemId nulo'}`);
  }

  return {
    itemId: addResult.data.itemId,
    issueId: found.issueId,
    number: found.number,
    title: found.title,
    url: found.url,
  };
}

/**
 * Busca metadados completos de uma issue pelo número (REST API + project item).
 * @param {number} issueNumber — número da issue
 * @param {{ includeProjectItem?: boolean }} [opts]
 * @returns {{ number: number, title: string, body: string, labels: string[], assignees: string[], milestone: object|null, itemId?: string|null }}
 */
export function findIssueWithMetadata(issueNumber, opts = {}) {
  const projectId = opts.includeProjectItem ? getProjectId() : undefined;
  return _findIssueWithMetadata(REPO_OWNER, REPO_NAME, issueNumber, projectId);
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
 * Usa getProjectIdAsync internamente para não bloquear o event loop —
 * permite overlap real com outros spawns num Promise.allSettled.
 * @returns {Promise<Array<{ title, number, status }>>}
 */
export const listProjectItemsAsync = memoizeAsync(async function listProjectItemsAsync() {
  const projectId = await getProjectIdAsync();
  return _listProjectItemsAsync(projectId);
}, { ttlMs: 60000 });

// ─── resolveIssueOrDraft ──────────────────────────────────────────────────────

/**
 * Tenta encontrar um DraftIssue ou Issue pelo título — 1 varredura do board.
 *
 * Usa `findIssueOrDraftByTitle` (query única com __typename) em vez de 2
 * varreduras separadas (DraftIssue + Issue). Ganho de 50% no sync start por título.
 *
 * @param {string} titleQuery — substring do título
 * @returns {{ type: 'draft', itemId, draftId, title, body }
 *          |{ type: 'issue', itemId, issueId, number, title, url }}
 * @throws se nenhum dos dois for encontrado ou ambíguo
 */
export function resolveIssueOrDraft(titleQuery) {
  return _findIssueOrDraftByTitle(getProjectId(), titleQuery);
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

/**
 * Define um campo customizado do projeto em um item.
 *
 * @param {string} fieldName — nome configurado em manage.config.json githubProject.customFields
 * @param {string} itemId
 * @param {string|number} value — optionId para single-select, texto/numero para outros
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export function setProjectField(fieldName, itemId, value) {
  const field = CUSTOM_FIELDS[fieldName];
  if (!field?.fieldId) {
    return { ok: false, error: `Campo "${fieldName}" nao configurado em githubProject.customFields` };
  }
  if (field.options && Object.keys(field.options).length > 0) {
    const optionId = field.options[value] ?? value;
    return _setSingleSelectField(getProjectId(), itemId, field.fieldId, optionId);
  }
  if (typeof value === 'number') {
    return _setNumberField(getProjectId(), itemId, field.fieldId, value);
  }
  return _setTextField(getProjectId(), itemId, field.fieldId, String(value));
}

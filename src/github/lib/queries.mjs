/**
 * github/lib/queries.mjs — Queries de leitura (Camada 2)
 *
 * Todas as funções recebem IDs como parâmetros — não importam config.mjs.
 * Isso permite testá-las com IDs arbitrários sem depender do manage.config.json.
 *
 * Dep: lib/transport/graphql.mjs (Camada 1), lib/sh.mjs (ghCli)
 */

import { execGraphQL, execGraphQLAsync } from './transport/graphql.mjs';
import { ghCli } from './sh.mjs';

// ─── fetchAllProjectItems ────────────────────────────────────────────────────

/**
 * Percorre TODAS as páginas do ProjectV2.items e retorna o array achatado de
 * nós crus.
 *
 * @param {string} projectId       — node-id do ProjectV2
 * @param {string} contentFragment — fragmento(s) inline para o campo `content`
 * @param {string} [extraItemFields] — campos adicionais no nó além de `id` e `content`
 * @returns {Array<object>} nós crus (cada nó tem ao menos `id` e `content`)
 */
function fetchAllProjectItems(projectId, contentFragment, extraItemFields = '') {
  const query = `
    query($projectId: ID!, $after: String) {
      node(id: $projectId) {
        ... on ProjectV2 {
          items(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              content { ${contentFragment} }
              ${extraItemFields}
            }
          }
        }
      }
    }
  `;

  const allItems = [];
  let after = null;
  do {
    const data = execGraphQL(query, { projectId, after });
    const nodes = data?.data?.node?.items?.nodes ?? [];
    const pageInfo = data?.data?.node?.items?.pageInfo ?? {};
    allItems.push(...nodes);
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);

  return allItems;
}

// ─── findDraftIssue ──────────────────────────────────────────────────────────

/**
 * Busca um DraftIssue no projeto pelo substring do título.
 *
 * @param {string} projectId   — node-id do ProjectV2
 * @param {string} titleQuery  — substring do título (case-insensitive)
 * @returns {{ itemId, draftId, title, body }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findDraftIssue(projectId, titleQuery) {
  const items = fetchAllProjectItems(projectId, '... on DraftIssue { id title body }');

  const matches = [];
  for (const item of items) {
    const draft = item.content;
    if (draft?.title?.toLowerCase().includes(titleQuery.toLowerCase())) {
      matches.push({ itemId: item.id, draftId: draft.id, title: draft.title, body: draft.body });
    }
  }

  if (matches.length === 0) throw new Error(`Draft issue "${titleQuery}" não encontrado`);
  if (matches.length > 1) throw new Error(`Ambíguo: ${matches.length} drafts encontrados com "${titleQuery}"`);
  return matches[0];
}

// ─── findIssue ───────────────────────────────────────────────────────────────

/**
 * Busca um Issue no projeto pelo substring do título.
 *
 * @param {string} projectId   — node-id do ProjectV2
 * @param {string} titleQuery  — substring do título (case-insensitive)
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findIssue(projectId, titleQuery) {
  const items = fetchAllProjectItems(projectId, '... on Issue { id number title url }');

  const matches = [];
  for (const item of items) {
    const issue = item.content;
    if (issue?.title?.toLowerCase().includes(titleQuery.toLowerCase())) {
      matches.push({ itemId: item.id, issueId: issue.id, number: issue.number, title: issue.title, url: issue.url });
    }
  }

  if (matches.length === 0) throw new Error(`Issue "${titleQuery}" não encontrado`);
  if (matches.length > 1) throw new Error(`Ambíguo: ${matches.length} issues encontrados com "${titleQuery}"`);
  return matches[0];
}

// ─── findIssueByNumber ───────────────────────────────────────────────────────

/**
 * Busca um Issue no projeto pelo número exato.
 *
 * @param {string} projectId    — node-id do ProjectV2
 * @param {number} issueNumber  — número da issue
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se não encontrado
 */
export function findIssueByNumber(projectId, issueNumber) {
  const items = fetchAllProjectItems(projectId, '... on Issue { id number title url }');

  for (const item of items) {
    const issue = item.content;
    if (issue?.number === issueNumber) {
      return { itemId: item.id, issueId: issue.id, number: issue.number, title: issue.title, url: issue.url };
    }
  }

  throw new Error(`Issue #${issueNumber} não encontrado no projeto`);
}

// ─── findPR ──────────────────────────────────────────────────────────────────

/**
 * Busca um PR aberto pelo substring do título.
 *
 * @param {string} repoOwner  — dono do repositório
 * @param {string} repoName   — nome do repositório
 * @param {string} titleQuery — substring do título (case-insensitive)
 * @returns {{ id, number, title, headRefName }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findPR(repoOwner, repoName, titleQuery) {
  const query = `
    query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        pullRequests(first: 100, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes { id number title headRefName }
        }
      }
    }
  `;

  const data = execGraphQL(query, { owner: repoOwner, name: repoName });
  const prs = data?.data?.repository?.pullRequests?.nodes ?? [];
  const matches = prs.filter(p => p.title.toLowerCase().includes(titleQuery.toLowerCase()));

  if (matches.length === 0) throw new Error(`PR aberto "${titleQuery}" não encontrado`);
  if (matches.length > 1) throw new Error(`Ambíguo: ${matches.length} PRs encontrados com "${titleQuery}"`);
  return matches[0];
}

// ─── findIssueWithMetadata ───────────────────────────────────────────────────

/**
 * Busca metadados completos de uma issue pelo número (REST API).
 *
 * @param {string} repoOwner   — dono do repositório
 * @param {string} repoName    — nome do repositório
 * @param {number} issueNumber — número da issue
 * @returns {{ body: string, labels: string[], assignees: string[], milestone: { number: number, title: string }|null }}
 */
export function findIssueWithMetadata(repoOwner, repoName, issueNumber) {
  const data = JSON.parse(
    ghCli(['api', `repos/${repoOwner}/${repoName}/issues/${issueNumber}`], { timeout: 15000 })
  );
  return {
    body: data.body ?? '',
    labels: (data.labels ?? []).map((l) => l.name),
    assignees: (data.assignees ?? []).map((a) => a.login),
    milestone: data.milestone
      ? { number: data.milestone.number, title: data.milestone.title }
      : null,
  };
}

// ─── listProjectItems ────────────────────────────────────────────────────────

/**
 * Retorna todos os itens do projeto com título, número e status.
 *
 * @param {string} projectId — node-id do ProjectV2
 * @returns {Array<{ title, number, status }>}
 */
export function listProjectItems(projectId) {
  const rawItems = fetchAllProjectItems(
    projectId,
    '... on DraftIssue { title } ... on Issue { title number }',
    `fieldValues(first: 20) {
      nodes {
        ... on ProjectV2ItemFieldSingleSelectValue {
          field { ... on ProjectV2FieldCommon { name } }
          name
        }
      }
    }`,
  );

  const items = [];
  for (const item of rawItems) {
    const content = item.content;
    if (!content?.title) continue;

    const statusNode = item.fieldValues?.nodes?.find(fv => fv?.field?.name === 'Status');
    const status = statusNode?.name ?? 'Sem status';

    items.push({
      title: content.title,
      number: content.number ? `#${content.number}` : '(draft)',
      status,
    });
  }

  return items;
}

// ─── async variants ───────────────────────────────────────────────────────────

/**
 * Percorre todas as páginas do ProjectV2.items de forma assíncrona.
 * @param {string} projectId
 * @param {string} contentFragment
 * @param {string} [extraItemFields]
 * @returns {Promise<Array<object>>}
 */
async function fetchAllProjectItemsAsync(projectId, contentFragment, extraItemFields = '') {
  const query = `
    query($projectId: ID!, $after: String) {
      node(id: $projectId) {
        ... on ProjectV2 {
          items(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              content { ${contentFragment} }
              ${extraItemFields}
            }
          }
        }
      }
    }
  `;

  const allItems = [];
  let after = null;
  do {
    const data = await execGraphQLAsync(query, { projectId, after });
    const nodes = data?.data?.node?.items?.nodes ?? [];
    const pageInfo = data?.data?.node?.items?.pageInfo ?? {};
    allItems.push(...nodes);
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);

  return allItems;
}

/**
 * Retorna todos os itens do projeto com título, número e status (assíncrono).
 * @param {string} projectId
 * @returns {Promise<Array<{ title, number, status }>>}
 */
export async function listProjectItemsAsync(projectId) {
  const rawItems = await fetchAllProjectItemsAsync(
    projectId,
    '... on DraftIssue { title } ... on Issue { title number }',
    `fieldValues(first: 20) {
      nodes {
        ... on ProjectV2ItemFieldSingleSelectValue {
          field { ... on ProjectV2FieldCommon { name } }
          name
        }
      }
    }`,
  );

  const items = [];
  for (const item of rawItems) {
    const content = item.content;
    if (!content?.title) continue;

    const statusNode = item.fieldValues?.nodes?.find(fv => fv?.field?.name === 'Status');
    const status = statusNode?.name ?? 'Sem status';

    items.push({
      title: content.title,
      number: content.number ? `#${content.number}` : '(draft)',
      status,
    });
  }

  return items;
}

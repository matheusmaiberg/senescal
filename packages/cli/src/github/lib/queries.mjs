/**
 * github/lib/queries.mjs — Queries de leitura (Camada 2)
 *
 * Todas as funcoes recebem IDs como parametros — nao importam config.mjs.
 * Isso permite testa-las com IDs arbitrarios sem depender do manage.config.json.
 *
 * Dep: lib/transport/graphql.mjs (Camada 1), lib/sh.mjs (ghCli)
 */

import { execGraphQL, execGraphQLAsync } from './transport/graphql.mjs';
import { ghCli } from './sh.mjs';
import { pipelineStateOf } from './playbook.mjs';

// ─── fetchAllProjectItems ────────────────────────────────────────────────────

/**
 * Percorre TODAS as paginas do ProjectV2.items e retorna o array achatado de
 * nos crus.
 *
 * Suporta early-exit via callback `onPage(nodes) => boolean`:
 * quando retorna `true`, a paginação para imediatamente.
 * Callers de busca por número usam isso para parar na 1ª ocorrência.
 *
 * @param {string} projectId         — node-id do ProjectV2
 * @param {string} contentFragment   — fragmento(s) inline para o campo `content`
 * @param {string} [extraItemFields] — campos adicionais no nó além de `id` e `content`
 * @param {(nodes: object[]) => boolean} [onPage] — callback por página; true = stop
 * @returns {Array<object>} nós crus (cada nó tem ao menos `id` e `content`)
 */
function fetchAllProjectItems(projectId, contentFragment, extraItemFields = '', onPage = null) {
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
    if (onPage && onPage(nodes)) break; // early-exit
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);

  return allItems;
}

// ─── findDraftIssue ──────────────────────────────────────────────────────────

/**
 * Busca um DraftIssue no projeto pelo substring do titulo.
 *
 * @param {string} projectId   — node-id do ProjectV2
 * @param {string} titleQuery  — substring do titulo (case-insensitive)
 * @returns {{ itemId, draftId, title, body }}
 * @throws se nenhum ou multiplos encontrados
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

  if (matches.length === 0) throw new Error(`Draft issue "${titleQuery}" nao encontrado`);
  if (matches.length > 1) throw new Error(`Ambiguo: ${matches.length} drafts encontrados com "${titleQuery}"`);
  return matches[0];
}

// ─── findIssue ───────────────────────────────────────────────────────────────

/**
 * Busca um Issue no projeto pelo substring do titulo.
 *
 * @param {string} projectId   — node-id do ProjectV2
 * @param {string} titleQuery  — substring do titulo (case-insensitive)
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se nenhum ou multiplos encontrados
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

  if (matches.length === 0) throw new Error(`Issue "${titleQuery}" nao encontrado`);
  if (matches.length > 1) throw new Error(`Ambiguo: ${matches.length} issues encontrados com "${titleQuery}"`);
  return matches[0];
}

// ─── findIssueByNumber ───────────────────────────────────────────────────────

/**
 * Busca um Issue no projeto pelo numero exato.
 *
 * @param {string} projectId    — node-id do ProjectV2
 * @param {number} issueNumber  — numero da issue
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se nao encontrado
 */
export function findIssueByNumber(projectId, issueNumber) {
  let found = null;
  fetchAllProjectItems(
    projectId,
    '... on Issue { id number title url }',
    '',
    (nodes) => {
      for (const item of nodes) {
        if (item.content?.number === issueNumber) {
          found = item;
          return true; // early-exit
        }
      }
      return false;
    },
  );

  if (!found) throw new Error(`Issue #${issueNumber} nao encontrada no projeto`);
  const issue = found.content;
  return { itemId: found.id, issueId: issue.id, number: issue.number, title: issue.title, url: issue.url };
}

// ─── findRepoIssueByNumber ───────────────────────────────────────────────────

/**
 * Busca uma issue direto no repositorio pelo numero exato — independe do
 * Projects board. Deterministico: uma unica query, sem paginacao.
 *
 * @param {string} repoOwner    — dono do repositorio
 * @param {string} repoName     — nome do repositorio
 * @param {number} issueNumber  — numero da issue
 * @returns {{ itemId: null, issueId, number, title, url }}
 * @throws se nao encontrada
 */
export function findRepoIssueByNumber(repoOwner, repoName, issueNumber) {
  const query = `
    query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) { id number title url }
      }
    }
  `;
  let data;
  try {
    data = execGraphQL(query, { owner: repoOwner, name: repoName, number: issueNumber });
  } catch {
    throw new Error(`Issue #${issueNumber} nao encontrada em ${repoOwner}/${repoName}`);
  }
  const issue = data?.data?.repository?.issue;
  if (!issue) throw new Error(`Issue #${issueNumber} nao encontrada em ${repoOwner}/${repoName}`);
  return { itemId: null, issueId: issue.id, number: issue.number, title: issue.title, url: issue.url };
}

// ─── findRepoIssueByNumberREST ────────────────────────────────────────────────

/**
 * Busca uma issue direto no repositório pelo número exato via REST — independe
 * do Projects board e do escopo `read:project`. Usada como fallback quando o
 * token não tem `read:project` (ou `project`) e a query GraphQL via
 * `findIssueProjectItem` (que toca `issue.projectItems`) falha com
 * INSUFFICIENT_SCOPES — token com apenas `repo`/`read:org` resolve este caminho.
 *
 * Mesmo contrato de retorno do `findRepoIssueByNumber` (GraphQL), mas usando o
 * endpoint REST `GET repos/:owner/:repo/issues/:n` (mesmo transporte de
 * `findIssueWithMetadata`). `node_id` (REST) == `id` (GraphQL node) — é o
 * mesmo node-id da issue.
 *
 * @param {string} repoOwner    — dono do repositório
 * @param {string} repoName     — nome do repositório
 * @param {number} issueNumber  — número da issue
 * @returns {{ itemId: null, issueId: string|null, number: number, title: string, url: string }}
 * @throws se não encontrada (REST 404) ou falha de rede — o caller NÃO engole.
 */
export function findRepoIssueByNumberREST(repoOwner, repoName, issueNumber) {
  let data;
  try {
    data = JSON.parse(
      ghCli(['api', `repos/${repoOwner}/${repoName}/issues/${issueNumber}`], { timeout: 15000 }),
    );
  } catch (err) {
    throw new Error(`Issue #${issueNumber} não encontrada em ${repoOwner}/${repoName}: ${err.message}`);
  }
  if (!data || data.number == null) {
    throw new Error(`Issue #${issueNumber} não encontrada em ${repoOwner}/${repoName}`);
  }
  return {
    itemId: null,
    issueId: data.node_id ?? null,
    number: data.number,
    title: data.title ?? '',
    url: data.html_url ?? '',
  };
}

// ─── batchGetIssueInfos ──────────────────────────────────────────────────────

/**
 * Busca estado E título de múltiplas issues numa única query aliased.
 *
 * Usado pelo check/queue para resolver bloqueadores fora do milestone sem
 * N spawns seriais. Query aliased: `i15: issue(number:15){state title}`.
 * Mesmo custo de rede de um batch só-de-estado (1 round-trip GraphQL).
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number[]} issueNumbers — números das issues a consultar
 * @returns {Map<number, { state: string, title: string|null }>}
 */
export function batchGetIssueInfos(repoOwner, repoName, issueNumbers) {
  const result = new Map();
  if (issueNumbers.length === 0) return result;

  // Monta query com aliases: i15: issue(number:15){state title}
  const fields = issueNumbers
    .map((n) => `i${n}: issue(number: ${n}) { state title }`)
    .join('\n      ');
  const query = `
    query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        ${fields}
      }
    }
  `;

  let data;
  try {
    data = execGraphQL(query, { owner: repoOwner, name: repoName });
  } catch (err) {
    // Falha total: todos ficam como unknown
    process.stderr.write(`[queue] batchGetIssueInfos falhou: ${err.message}\n`);
    for (const n of issueNumbers) result.set(n, { state: 'unknown', title: null });
    return result;
  }

  const repo = data?.data?.repository ?? {};
  for (const n of issueNumbers) {
    const alias = `i${n}`;
    result.set(n, { state: repo[alias]?.state ?? 'unknown', title: repo[alias]?.title ?? null });
  }
  return result;
}

/**
 * Busca o estado (open|closed) de múltiplas issues numa única query aliased.
 * Wrapper de compatibilidade sobre batchGetIssueInfos — mantém o contrato
 * `Map<number, string>` para callers que só precisam do estado.
 *
 * @param {string} repoOwner
 * @param {string} repoName
 * @param {number[]} issueNumbers — números das issues a consultar
 * @returns {Map<number, string>} mapa número → state ('open'|'closed'|'unknown')
 */
export function batchGetIssueStates(repoOwner, repoName, issueNumbers) {
  const infos = batchGetIssueInfos(repoOwner, repoName, issueNumbers);
  return new Map([...infos].map(([n, i]) => [n, i.state]));
}

// ─── findRepoIssueByTitle ────────────────────────────────────────────────────

/**
 * Busca uma issue ABERTA no repositorio por substring do titulo — independe
 * do Projects board. Mesmo padrao de paginacao/ambiguidade do findPR.
 *
 * @param {string} repoOwner   — dono do repositorio
 * @param {string} repoName    — nome do repositorio
 * @param {string} titleQuery  — substring do titulo (case-insensitive)
 * @returns {{ itemId: null, issueId, number, title, url }}
 * @throws se nenhuma ou multiplas encontradas
 */
export function findRepoIssueByTitle(repoOwner, repoName, titleQuery) {
  const query = `
    query($owner: String!, $name: String!, $after: String) {
      repository(owner: $owner, name: $name) {
        issues(first: 100, after: $after, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes { id number title url }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  `;

  const matches = [];
  let after = null;
  do {
    const data = execGraphQL(query, { owner: repoOwner, name: repoName, after });
    const page = data?.data?.repository?.issues;
    for (const issue of page?.nodes ?? []) {
      if (issue.title.toLowerCase().includes(titleQuery.toLowerCase())) {
        matches.push(issue);
      }
    }
    after = page?.pageInfo?.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after && matches.length <= 1); // continua ate achar 2+ ou acabar

  if (matches.length === 0) throw new Error(`Issue aberta "${titleQuery}" nao encontrada no repositorio`);
  if (matches.length > 1) {
    const list = matches.slice(0, 5).map((m) => `#${m.number}`).join(', ');
    throw new Error(`Ambiguo: ${matches.length} issues abertas com "${titleQuery}" (${list}) — use o numero (#N)`);
  }
  const issue = matches[0];
  return { itemId: null, issueId: issue.id, number: issue.number, title: issue.title, url: issue.url };
}

// ─── findPR ──────────────────────────────────────────────────────────────────

/**
 * Busca um PR aberto pelo substring do titulo.
 *
 * @param {string} repoOwner  — dono do repositorio
 * @param {string} repoName   — nome do repositorio
 * @param {string} titleQuery — substring do titulo (case-insensitive)
 * @returns {{ id, number, title, headRefName }}
 * @throws se nenhum ou multiplos encontrados
 */
export function findPR(repoOwner, repoName, titleQuery) {
  const query = `
    query($owner: String!, $name: String!, $after: String) {
      repository(owner: $owner, name: $name) {
        pullRequests(first: 100, after: $after, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes { id number title headRefName }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  `;

  const matches = [];
  let after = null;
  do {
    const data = execGraphQL(query, { owner: repoOwner, name: repoName, after });
    const page = data?.data?.repository?.pullRequests;
    const prs = page?.nodes ?? [];
    for (const p of prs) {
      if (p.title.toLowerCase().includes(titleQuery.toLowerCase())) {
        matches.push(p);
      }
    }
    after = page?.pageInfo?.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after && matches.length <= 1); // continua ate achar 2+ ou acabar

  if (matches.length === 0) throw new Error(`PR aberto "${titleQuery}" nao encontrado`);
  if (matches.length > 1) throw new Error(`Ambiguo: ${matches.length} PRs encontrados com "${titleQuery}"`);
  return matches[0];
}

// ─── findProjectItemForPR ────────────────────────────────────────────────────

/**
 * Busca o item de um PullRequest no projeto pelo numero.
 *
 * @param {string} projectId — node-id do ProjectV2
 * @param {number} prNumber — numero do PR
 * @returns {{ itemId, prId, number, title, url }}
 * @throws se nao encontrado
 */
export function findProjectItemForPR(projectId, prNumber) {
  const items = fetchAllProjectItems(projectId, '... on PullRequest { id number title url }');

  for (const item of items) {
    const pr = item.content;
    if (pr?.number === prNumber) {
      return { itemId: item.id, prId: pr.id, number: pr.number, title: pr.title, url: pr.url };
    }
  }

  throw new Error(`PR #${prNumber} nao encontrado no projeto`);
}

// ─── findProjectItemForIssue ─────────────────────────────────────────────────

/**
 * Busca o item de uma Issue no projeto pelo numero.
 *
 * @param {string} projectId — node-id do ProjectV2
 * @param {number} issueNumber — numero da issue
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se nao encontrado
 */
export function findProjectItemForIssue(projectId, issueNumber) {
  let found = null;
  fetchAllProjectItems(
    projectId,
    '... on Issue { id number title url }',
    '',
    (nodes) => {
      for (const item of nodes) {
        if (item.content?.number === issueNumber) {
          found = item;
          return true; // early-exit
        }
      }
      return false;
    },
  );

  if (!found) throw new Error(`Issue #${issueNumber} nao encontrada no projeto`);
  const issue = found.content;
  return { itemId: found.id, issueId: issue.id, number: issue.number, title: issue.title, url: issue.url };
}

// ─── findIssueWithMetadata ───────────────────────────────────────────────────

/**
 * Busca metadados completos de uma issue pelo numero (REST API) e,
 * opcionalmente, o item do projeto (GraphQL).
 *
 * @param {string} repoOwner   — dono do repositorio
 * @param {string} repoName    — nome do repositorio
 * @param {number} issueNumber — numero da issue
 * @param {string} [projectId] — node-id do ProjectV2 para resolver itemId
 * @returns {{ number: number, title: string, body: string, state: string, pipelineState: string|null, labels: string[], assignees: string[], milestone: { number: number, title: string }|null, itemId?: string|null, status?: string|null }}
 */
export function findIssueWithMetadata(repoOwner, repoName, issueNumber, projectId) {
  const data = JSON.parse(
    ghCli(['api', `repos/${repoOwner}/${repoName}/issues/${issueNumber}`], { timeout: 15000 })
  );

  let itemId = null;
  if (projectId) {
    try {
      const item = findProjectItemForIssue(projectId, issueNumber);
      itemId = item.itemId;
      // status nao e retornado por findProjectItemForIssue; caller pode buscar se necessario
    } catch {
      itemId = null;
    }
  }

  return {
    number: data.number,
    title: data.title ?? '',
    body: data.body ?? '',
    state: data.state ?? 'open', // 'open' | 'closed' — state CANÔNICO (fail-open se REST omitir)
    pipelineState: pipelineStateOf((data.labels ?? []).map((l) => l.name)),
    labels: (data.labels ?? []).map((l) => l.name),
    assignees: (data.assignees ?? []).map((a) => a.login),
    milestone: data.milestone
      ? { number: data.milestone.number, title: data.milestone.title }
      : null,
    itemId,
  };
}

// ─── findIssueProjectItem ────────────────────────────────────────────────────

/**
 * Resolve o project item de uma issue pelo caminho da própria issue —
 * `repository.issue(number).projectItems(first: 10)` — filtrado pelo projectId.
 *
 * 1 query GraphQL no caminho comum (item já no board).
 * Muito mais rápido que paginar todos os itens do projeto inteiro.
 *
 * @param {string} repoOwner   — dono do repositório
 * @param {string} repoName    — nome do repositório
 * @param {number} issueNumber — número da issue
 * @param {string} projectId   — node-id do ProjectV2 para filtrar
 * @returns {{
 *   issueId: string,
 *   number: number,
 *   title: string,
 *   url: string,
 *   itemId: string | null
 * } | null} null se a issue não for encontrada no repositório.
 *   itemId é null se a issue existe mas não está no projeto.
 */
export function findIssueProjectItem(repoOwner, repoName, issueNumber, projectId) {
  const query = `
    query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) {
          id number title url
          projectItems(first: 10) {
            nodes {
              id
              project { id }
            }
          }
        }
      }
    }
  `;
  const data = execGraphQL(query, { owner: repoOwner, name: repoName, number: issueNumber });
  const issue = data?.data?.repository?.issue;
  if (!issue) return null;

  const projectItem = issue.projectItems?.nodes?.find(n => n.project?.id === projectId);

  return {
    issueId: issue.id,
    number: issue.number,
    title: issue.title,
    url: issue.url,
    itemId: projectItem?.id ?? null,
  };
}

// ─── findIssueOrDraftByTitle ─────────────────────────────────────────────────

/**
 * Busca DraftIssue ou Issue no projeto pelo título — UMA única varredura do board.
 *
 * Usa `__typename` + fragments inline para distinguir os tipos na mesma query,
 * cortando de 2 varreduras completas para 1 (ganho de 50% em sync start por título).
 *
 * @param {string} projectId   — node-id do ProjectV2
 * @param {string} titleQuery  — substring do título (case-insensitive)
 * @returns {{ type: 'draft', itemId, draftId, title, body }
 *          |{ type: 'issue', itemId, issueId, number, title, url }}
 * @throws se nenhum encontrado ou ambíguo
 */
export function findIssueOrDraftByTitle(projectId, titleQuery) {
  const items = fetchAllProjectItems(
    projectId,
    `__typename
     ... on DraftIssue { id title body }
     ... on Issue { id number title url }`,
  );

  const lower = titleQuery.toLowerCase();
  const matches = [];

  for (const item of items) {
    const c = item.content;
    if (!c?.title?.toLowerCase().includes(lower)) continue;

    if (c.__typename === 'DraftIssue') {
      matches.push({ type: 'draft', itemId: item.id, draftId: c.id, title: c.title, body: c.body });
    } else if (c.__typename === 'Issue') {
      matches.push({ type: 'issue', itemId: item.id, issueId: c.id, number: c.number, title: c.title, url: c.url });
    }
  }

  if (matches.length === 0) {
    throw new Error(`Nenhum DraftIssue ou Issue encontrado com título "${titleQuery}"`);
  }
  if (matches.length > 1) {
    const list = matches.slice(0, 3).map((m) => `"${m.title}"`).join(', ');
    throw new Error(`Ambíguo: ${matches.length} itens com "${titleQuery}" (${list}) — use título mais específico`);
  }
  return matches[0];
}

// ─── listProjectItems ────────────────────────────────────────────────────────

/**
 * Retorna todos os itens do projeto com titulo, numero e status.
 *
 * @param {string} projectId — node-id do ProjectV2
 * @returns {Array<{ title, number, status }>}
 */
export function listProjectItems(projectId) {
  const rawItems = fetchAllProjectItems(
    projectId,
    '... on DraftIssue { title } ... on Issue { title number }',
    // fieldValueByName reduz payload vs fieldValues(first:20) + filtro no cliente
    `fieldValueByName(name: "Status") {
      ... on ProjectV2ItemFieldSingleSelectValue {
        name
      }
    }`,
  );

  const items = [];
  for (const item of rawItems) {
    const content = item.content;
    if (!content?.title) continue;

    const status = item.fieldValueByName?.name ?? 'Sem status';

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
 * Percorre todas as paginas do ProjectV2.items de forma assincrona.
 * Suporta early-exit via callback `onPage(nodes) => boolean`.
 * @param {string} projectId
 * @param {string} contentFragment
 * @param {string} [extraItemFields]
 * @param {(nodes: object[]) => boolean} [onPage]
 * @returns {Promise<Array<object>>}
 */
async function fetchAllProjectItemsAsync(projectId, contentFragment, extraItemFields = '', onPage = null) {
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
    if (onPage && onPage(nodes)) break; // early-exit
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);

  return allItems;
}

/**
 * Retorna todos os itens do projeto com titulo, numero e status (assincrono).
 * @param {string} projectId
 * @returns {Promise<Array<{ title, number, status }>>}
 */
export async function listProjectItemsAsync(projectId) {
  const rawItems = await fetchAllProjectItemsAsync(
    projectId,
    '... on DraftIssue { title } ... on Issue { title number }',
    // fieldValueByName reduz payload vs fieldValues(first:20) + filtro no cliente
    `fieldValueByName(name: "Status") {
      ... on ProjectV2ItemFieldSingleSelectValue {
        name
      }
    }`,
  );

  const items = [];
  for (const item of rawItems) {
    const content = item.content;
    if (!content?.title) continue;

    const status = item.fieldValueByName?.name ?? 'Sem status';

    items.push({
      title: content.title,
      number: content.number ? `#${content.number}` : '(draft)',
      status,
    });
  }

  return items;
}

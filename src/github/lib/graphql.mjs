/**
 * github/lib/graphql.mjs — Adaptadores GraphQL e helpers compartilhados
 *
 * Todas as funções de consulta/mutação no GitHub GraphQL API usadas pelos
 * plugins de github/sync/ e github/check/.
 *
 * Usa `gh api graphql` (autenticação via gh CLI).
 * Para sub-issues usa curl direto com o header GraphQL-Features.
 */

import { execSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  PROJECT_ID,
  REPO_OWNER,
  REPO_NAME,
  REPO_ID,
  STATUS_FIELD_ID,
  TYPE_FIELD_ID,
  TYPE_OPTIONS,
} from './config.mjs';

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
    const out = execSync(`gh project list --owner ${REPO_OWNER} --format json`, {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 15000,
    });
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

// ─── execGraphQL ─────────────────────────────────────────────────────────────

/**
 * Executa uma query/mutation GraphQL via `gh api graphql`.
 *
 * @param {string} query
 * @param {object} variables
 * @returns {object} — resposta JSON completa (data + errors)
 * @throws {Error} se o comando falhar
 */
export function execGraphQL(query, variables = {}) {
  const payload = JSON.stringify({ query, variables });
  try {
    const result = execSync('gh api graphql --input -', {
      input: payload,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 30000,
    });
    return JSON.parse(result);
  } catch (err) {
    const stderr = err.stderr?.toString() ?? '';
    throw new Error(`GraphQL error: ${stderr || err.message}`);
  }
}

// ─── execGraphQLSubIssues ────────────────────────────────────────────────────

/**
 * Executa query/mutation com o header `GraphQL-Features: sub_issues`.
 * Usa curl porque `gh api` não suporta esse header experimental.
 *
 * @param {string} query
 * @param {object} variables
 * @returns {object}
 */
export function execGraphQLSubIssues(query, variables = {}) {
  const token = execSync('gh auth token', { encoding: 'utf-8' }).trim();
  const payload = JSON.stringify({ query, variables });
  const tmpFile = join(tmpdir(), `vml-graphql-${Date.now()}.json`);
  writeFileSync(tmpFile, payload, 'utf-8');

  try {
    const cmd = [
      'curl -s -X POST https://api.github.com/graphql',
      `-H "Authorization: Bearer ${token}"`,
      '-H "Content-Type: application/json"',
      '-H "GraphQL-Features: sub_issues"',
      `-d "@${tmpFile}"`,
    ].join(' ');
    const result = execSync(cmd, { encoding: 'utf-8', timeout: 30000 });
    return JSON.parse(result);
  } finally {
    try { unlinkSync(tmpFile); } catch { /* ignorar */ }
  }
}

// ─── runSync ─────────────────────────────────────────────────────────────────

/**
 * Executa comando shell síncrono retornando stdout sem whitespace.
 * @param {string} cmd
 * @param {{ cwd?: string }} [opts]
 * @returns {string}
 */
export function runSync(cmd, { cwd } = {}) {
  return execSync(cmd, { encoding: 'utf-8', cwd, timeout: 30000 }).trim();
}

// ─── getCurrentBranch ────────────────────────────────────────────────────────

/**
 * Retorna o nome da branch atual.
 * @param {string} repoRoot — caminho absoluto da raiz do repo
 * @returns {string}
 */
export function getCurrentBranch(repoRoot) {
  return runSync('git branch --show-current', { cwd: repoRoot });
}

// ─── slugify ─────────────────────────────────────────────────────────────────

/**
 * Converte texto em slug de branch (lowercase, hífens, max 50 chars).
 * @param {string} text
 * @returns {string}
 */
export function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .substring(0, 50)
    .replace(/-+$/, '');
}

// ─── inferType ───────────────────────────────────────────────────────────────

/**
 * Infere o option ID de Type a partir do prefixo do título (feat:, fix:, etc).
 * @param {string} title
 * @returns {string|null}
 */
export function inferType(title) {
  const prefix = title.split(':')[0]?.toLowerCase().trim();
  return TYPE_OPTIONS[prefix] ?? null;
}

// ─── findDraftIssue ──────────────────────────────────────────────────────────

/**
 * Busca um DraftIssue no projeto pelo substring do título.
 * @param {string} titleQuery
 * @returns {{ itemId, draftId, title }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findDraftIssue(titleQuery) {
  const query = `
    query($projectId: ID!, $after: String) {
      node(id: $projectId) {
        ... on ProjectV2 {
          items(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              content {
                ... on DraftIssue { id title body }
              }
            }
          }
        }
      }
    }
  `;

  const matches = [];
  let after = null;
  do {
    const data = execGraphQL(query, { projectId: getProjectId(), after });
    const items = data?.data?.node?.items?.nodes ?? [];
    const pageInfo = data?.data?.node?.items?.pageInfo ?? {};

    for (const item of items) {
      const draft = item.content;
      if (draft?.title?.toLowerCase().includes(titleQuery.toLowerCase())) {
        matches.push({ itemId: item.id, draftId: draft.id, title: draft.title, body: draft.body });
      }
    }
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);

  if (matches.length === 0) throw new Error(`Draft issue "${titleQuery}" não encontrado`);
  if (matches.length > 1) throw new Error(`Ambíguo: ${matches.length} drafts encontrados com "${titleQuery}"`);
  return matches[0];
}

// ─── findIssue ───────────────────────────────────────────────────────────────

/**
 * Busca um Issue no projeto pelo substring do título.
 * @param {string} titleQuery
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findIssue(titleQuery) {
  const query = `
    query($projectId: ID!, $after: String) {
      node(id: $projectId) {
        ... on ProjectV2 {
          items(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              content {
                ... on Issue { id number title url }
              }
            }
          }
        }
      }
    }
  `;

  const matches = [];
  let after = null;
  do {
    const data = execGraphQL(query, { projectId: getProjectId(), after });
    const items = data?.data?.node?.items?.nodes ?? [];
    const pageInfo = data?.data?.node?.items?.pageInfo ?? {};

    for (const item of items) {
      const issue = item.content;
      if (issue?.title?.toLowerCase().includes(titleQuery.toLowerCase())) {
        matches.push({ itemId: item.id, issueId: issue.id, number: issue.number, title: issue.title, url: issue.url });
      }
    }
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);

  if (matches.length === 0) throw new Error(`Issue "${titleQuery}" não encontrado`);
  if (matches.length > 1) throw new Error(`Ambíguo: ${matches.length} issues encontrados com "${titleQuery}"`);
  return matches[0];
}

// ─── findIssueByNumber ───────────────────────────────────────────────────────

/**
 * Busca um Issue no projeto pelo número exato.
 * @param {number} issueNumber
 * @returns {{ itemId, issueId, number, title, url }}
 * @throws se não encontrado
 */
export function findIssueByNumber(issueNumber) {
  const query = `
    query($projectId: ID!, $after: String) {
      node(id: $projectId) {
        ... on ProjectV2 {
          items(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              content {
                ... on Issue { id number title url }
              }
            }
          }
        }
      }
    }
  `;

  let after = null;
  do {
    const data = execGraphQL(query, { projectId: getProjectId(), after });
    const items = data?.data?.node?.items?.nodes ?? [];
    const pageInfo = data?.data?.node?.items?.pageInfo ?? {};

    for (const item of items) {
      const issue = item.content;
      if (issue?.number === issueNumber) {
        return { itemId: item.id, issueId: issue.id, number: issue.number, title: issue.title, url: issue.url };
      }
    }
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);

  throw new Error(`Issue #${issueNumber} não encontrado no projeto`);
}

// ─── findPR ──────────────────────────────────────────────────────────────────

/**
 * Busca um PR aberto pelo substring do título.
 * @param {string} titleQuery
 * @returns {{ id, number, title, headRefName }}
 * @throws se nenhum ou múltiplos encontrados
 */
export function findPR(titleQuery) {
  const query = `
    query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        pullRequests(first: 100, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes { id number title headRefName }
        }
      }
    }
  `;

  const data = execGraphQL(query, { owner: REPO_OWNER, name: REPO_NAME });
  const prs = data?.data?.repository?.pullRequests?.nodes ?? [];
  const matches = prs.filter(p => p.title.toLowerCase().includes(titleQuery.toLowerCase()));

  if (matches.length === 0) throw new Error(`PR aberto "${titleQuery}" não encontrado`);
  if (matches.length > 1) throw new Error(`Ambíguo: ${matches.length} PRs encontrados com "${titleQuery}"`);
  return matches[0];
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
  const query = `
    query($projectId: ID!, $after: String) {
      node(id: $projectId) {
        ... on ProjectV2 {
          items(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              content {
                ... on DraftIssue { title }
                ... on Issue { title number }
              }
              fieldValues(first: 20) {
                nodes {
                  ... on ProjectV2ItemFieldSingleSelectValue {
                    field { ... on ProjectV2FieldCommon { name } }
                    name
                  }
                }
              }
            }
          }
        }
      }
    }
  `;

  const items = [];
  let after = null;
  do {
    const data = execGraphQL(query, { projectId: getProjectId(), after });
    const pageItems = data?.data?.node?.items?.nodes ?? [];
    const pageInfo  = data?.data?.node?.items?.pageInfo ?? {};

    for (const item of pageItems) {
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
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);

  return items;
}

// ─── findIssueWithMetadata ───────────────────────────────────────────────────

/**
 * Busca metadados completos de uma issue pelo número (REST API).
 * @param {number} issueNumber
 * @returns {{ body: string, labels: string[], assignees: string[] }}
 */
export function findIssueWithMetadata(issueNumber) {
  const data = JSON.parse(
    execSync(`gh api repos/${REPO_OWNER}/${REPO_NAME}/issues/${issueNumber}`, {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 15000,
    }).trim()
  );
  return {
    body: data.body ?? '',
    labels: (data.labels ?? []).map((l) => l.name),
    assignees: (data.assignees ?? []).map((a) => a.login),
  };
}

// ─── requireToken ────────────────────────────────────────────────────────────

/**
 * Verifica se o token GitHub está disponível.
 * Lança erro amigável se não estiver.
 */
export function requireToken() {
  try {
    const token = execSync('gh auth token', { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 5000 }).trim();
    if (!token) throw new Error('Token vazio');
    return token;
  } catch {
    throw new Error(
      'Token GitHub não disponível. Execute: gh auth login\n' +
      'Ou defina GITHUB_TOKEN no ambiente.'
    );
  }
}

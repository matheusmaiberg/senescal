/**
 * Namespace gitu — queries e constantes do GitHub GraphQL (Projects v2)
 *
 * FONTE ÚNICA das constantes = scripts/manage.config.json (blocos `repo` e
 * `githubProject`). As queries/mutations (strings GraphQL) ficam aqui.
 *
 * Consumidor vivo: prismanage/hooks/check-project-link.cjs → require("./lib/queries")
 */

// FONTE ÚNICA = manage.config.json (blocos `repo` e `githubProject`), resolvido
// via lib/root.cjs. Precedência: env > config. Sem fallbacks mágicos de projeto
// antigo — se o bloco githubProject não estiver preenchido, falha cedo e claro.
const { resolveProjectRoot, loadConfigTolerant } = require("./root.cjs");
const _cfg = loadConfigTolerant(resolveProjectRoot());
const _repo = _cfg.repo ?? {};
const _proj = _cfg.githubProject ?? {};
const _statusOpt = _proj.statusOptions ?? {};
const _typeOpt = _proj.typeOptions ?? {};

function requireRepo(key, value) {
  if (value === undefined || value === null || value === "") {
    throw new Error(
      `Configuracao GitHub ausente em manage.config.json: repo.${key}. ` +
      `Rode: prismanage setup check github`
    );
  }
  return value;
}

function requireProj(key, value) {
  if (value === undefined || value === null || value === "") {
    throw new Error(
      `Configuracao GitHub ausente em manage.config.json: githubProject.${key}. ` +
      `Rode: prismanage setup check github`
    );
  }
  return value;
}

const gitu = {
  /* ── Constantes do projeto (do manage.config.json) ────────────── */
  PROJECT_ID:  requireProj("projectId", _proj.projectId),
  PROJECT_NUM: _proj.number ?? 1,
  REPO_OWNER:  process.env.GITHUB_REPO_OWNER ?? requireRepo("owner", _repo.owner),
  REPO_NAME:   process.env.GITHUB_REPO_NAME ?? requireRepo("name", _repo.name),
  REPO_ID:     requireProj("repoId", _proj.repoId),

  /* ── IDs dos campos do Project v2 (undefined se ausente → consumidor falha claro) ── */
  fields: {
    status:    _proj.statusFieldId,
    type:      _proj.typeFieldId,
    startDate: _proj.startDateFieldId,
  },

  /* ── Option IDs do campo Status (do projeto real; sem fallback inventado) ── */
  status: {
    inProgress: _statusOpt.in_progress,
    review:     _statusOpt.review,
    done:       _statusOpt.done,
  },

  /* ── Option IDs do campo Type (mapeados por prefixo de commit) ── */
  types: {
    feat:     _typeOpt.feat,
    fix:      _typeOpt.fix,
    docs:     _typeOpt.docs,
    refactor: _typeOpt.refactor,
    perf:     _typeOpt.perf,
    test:     _typeOpt.test,
    chore:    _typeOpt.chore,
    style:    _typeOpt.style,
    seo:      _typeOpt.seo,
    content:  _typeOpt.content,
    data:     _typeOpt.data,
  },

  /* ── Queries ─────────────────────────────────────────────────── */
  queries: {
    /**
     * Busca paginada de todos os itens do projeto.
     * Retorna DraftIssue, Issue e PullRequest com campos completos.
     * Variáveis: { id: PROJECT_ID, after: String | null }
     */
    projectItems: `
      query($id: ID!, $after: String) {
        node(id: $id) {
          ... on ProjectV2 {
            items(first: 100, after: $after) {
              pageInfo { hasNextPage endCursor }
              nodes {
                id
                content {
                  ... on DraftIssue { id title body }
                  ... on Issue      { id number title url }
                  ... on PullRequest { id number title headRefName }
                }
              }
            }
          }
        }
      }
    `,

    /**
     * Busca paginada de itens do projeto incluindo fieldValues (Status etc.).
     * Usado no comando `list`.
     * Variáveis: { id: PROJECT_ID, after: String | null }
     */
    projectItemsWithStatus: `
      query($id: ID!, $after: String) {
        node(id: $id) {
          ... on ProjectV2 {
            items(first: 100, after: $after) {
              pageInfo { hasNextPage endCursor }
              nodes {
                id
                content {
                  ... on DraftIssue { title }
                  ... on Issue      { title number }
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
    `,

    /**
     * Busca PRs abertos do repositório.
     * Variáveis: { owner: REPO_OWNER, name: REPO_NAME }
     */
    openPullRequests: `
      query($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          pullRequests(first: 100, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes {
              id
              number
              title
              headRefName
            }
          }
        }
      }
    `,

    /**
     * Busca sub-issues de uma issue e resumo de progresso.
     * Requer header: GraphQL-Features: sub_issues
     * Variáveis: { id: issueId }
     */
    subIssues: `
      query($id: ID!) {
        node(id: $id) {
          ... on Issue {
            subIssues(first: 50) {
              nodes { number title state }
            }
            subIssuesSummary { total completed percentCompleted }
          }
        }
      }
    `,
  },

  /* ── Mutations ───────────────────────────────────────────────── */
  mutations: {
    /**
     * Atualiza um campo singleSelect (Status ou Type) de um item do projeto.
     * Variáveis: { projectId, itemId, fieldId, optionId }
     */
    updateSingleSelectField: `
      mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
        updateProjectV2ItemFieldValue(input: {
          projectId: $projectId
          itemId:    $itemId
          fieldId:   $fieldId
          value: { singleSelectOptionId: $optionId }
        }) {
          projectV2Item { id }
        }
      }
    `,

    /**
     * Atualiza um campo de data de um item do projeto.
     * Variáveis: { projectId, itemId, fieldId, date }
     */
    updateDateField: `
      mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $date: Date!) {
        updateProjectV2ItemFieldValue(input: {
          projectId: $projectId
          itemId:    $itemId
          fieldId:   $fieldId
          value: { date: $date }
        }) {
          projectV2Item { id }
        }
      }
    `,

    /**
     * Cria uma issue como sub-issue de outra.
     * Requer header: GraphQL-Features: sub_issues
     * Variáveis: { input: { repositoryId, title, parentIssueId } }
     */
    createIssue: `
      mutation($input: CreateIssueInput!) {
        createIssue(input: $input) {
          issue { number title url }
        }
      }
    `,

    /**
     * Vincula uma issue existente como sub-issue de outra.
     * Requer header: GraphQL-Features: sub_issues
     * Variáveis: { input: { issueId, subIssueId } }
     */
    addSubIssue: `
      mutation($input: AddSubIssueInput!) {
        addSubIssue(input: $input) {
          issue    { title number }
          subIssue { title number }
        }
      }
    `,
  },
};

module.exports = { gitu };

/**
 * Namespace gitu — queries e constantes do GitHub GraphQL (Projects v2)
 *
 * Consumidores:
 *   scripts/hooks/check-project-link.cjs  →  require("./lib/queries")
 *   scripts/src/commands/github.js        →  require("../../hooks/lib/queries")
 */

const gitu = {
  /* ── Constantes do projeto ────────────────────────────────────── */
  PROJECT_ID:  "PVT_kwHOBxvlyc4AZYLI",
  PROJECT_NUM: 1,
  REPO_OWNER:  "matheusmaiberg",
  REPO_NAME:   "fimdatrilha.com.br",
  REPO_ID:     "R_kgDOSVO70g",

  /* ── IDs dos campos do Project v2 ────────────────────────────── */
  fields: {
    status:    "PVTSSF_lAHOBxvlyc4BVHO_zhQlPJ0",
    type:      "PVTSSF_lAHOBxvlyc4BVHO_zhQlRKg",
    startDate: "PVTF_lAHOBxvlyc4BVHO_zhQlRKs",
  },

  /* ── Option IDs do campo Status ──────────────────────────────── */
  status: {
    inProgress: "150b4c4a",
    review:     "a6fcd18c",
    done:       "4afb546b",
  },

  /* ── Option IDs do campo Type (mapeados por prefixo de commit) ── */
  types: {
    feat:     "79ec9007", // Feature
    fix:      "e6342b3d", // Bug
    docs:     "06c051b7", // Docs
    refactor: "d9eb403c", // Refactor
    perf:     "5d143a15", // DevOps
    test:     "5d143a15", // DevOps
    chore:    "5d143a15", // DevOps
    style:    "9da4b900", // Design
    seo:      "efbb42af", // SEO
    content:  "c6a9b8af", // Content
    data:     "c6a9b8af", // Content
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

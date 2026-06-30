/**
 * Namespace gitu — queries e constantes do GitHub GraphQL (Projects v2)
 *
 * FONTE ÚNICA das constantes = scripts/manage.config.json (blocos `repo` e
 * `githubProject`). As queries/mutations (strings GraphQL) ficam aqui.
 *
 * Consumidor vivo: prismanage/hooks/check-project-link.cjs → require("./lib/queries")
 */

// prismanage/hooks/lib/ → scripts/  (env > config > fallback)
let _cfg = {};
try { _cfg = require("../../manage.config.json"); } catch {}
const _repo = _cfg.repo ?? {};
const _proj = _cfg.githubProject ?? {};
const _statusOpt = _proj.statusOptions ?? {};
const _typeOpt = _proj.typeOptions ?? {};

const gitu = {
  /* ── Constantes do projeto (do manage.config.json) ────────────── */
  PROJECT_ID:  _proj.projectId ?? "PVT_kwHOBxvlyc4BVHO_",
  PROJECT_NUM: _proj.number ?? 4,
  REPO_OWNER:  process.env.GITHUB_REPO_OWNER ?? _repo.owner ?? "groufy",
  REPO_NAME:   process.env.GITHUB_REPO_NAME ?? _repo.name ?? "fimdatrilha.com.br",
  REPO_ID:     _proj.repoId ?? "R_kgDOSVO70g",

  /* ── IDs dos campos do Project v2 ────────────────────────────── */
  fields: {
    status:    _proj.statusFieldId ?? "PVTSSF_lAHOBxvlyc4BVHO_zhQlPJ0",
    type:      _proj.typeFieldId ?? "PVTSSF_lAHOBxvlyc4BVHO_zhQlRKg",
    startDate: _proj.startDateFieldId ?? "PVTF_lAHOBxvlyc4BVHO_zhQlRKs",
  },

  /* ── Option IDs do campo Status ──────────────────────────────── */
  status: {
    inProgress: _statusOpt.in_progress ?? "150b4c4a",
    review:     _statusOpt.review ?? "a6fcd18c",
    done:       _statusOpt.done ?? "4afb546b",
  },

  /* ── Option IDs do campo Type (mapeados por prefixo de commit) ── */
  types: {
    feat:     _typeOpt.feat ?? "79ec9007",     // Feature
    fix:      _typeOpt.fix ?? "e6342b3d",      // Bug
    docs:     _typeOpt.docs ?? "06c051b7",     // Docs
    refactor: _typeOpt.refactor ?? "d9eb403c", // Refactor
    perf:     _typeOpt.perf ?? "5d143a15",     // DevOps
    test:     _typeOpt.test ?? "5d143a15",     // DevOps
    chore:    _typeOpt.chore ?? "5d143a15",    // DevOps
    style:    _typeOpt.style ?? "9da4b900",    // Design
    seo:      _typeOpt.seo ?? "efbb42af",      // SEO
    content:  _typeOpt.content ?? "c6a9b8af",  // Content
    data:     _typeOpt.data ?? "c6a9b8af",     // Content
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

// JSON Schemas compartilhados entre workflows. Fonte única — os workflows
// importam daqui em vez de cada um declarar sua cópia. Mudança de contrato
// (campo novo, field obrigatório) vira um único edit neste arquivo.
//
// Cada schema é um objeto JSON Schema válido (draft 7 subset) — o Agent SDK
// os aceita direto no parâmetro `schema` de `agent()`.
//
// Regra de nomeação: <CONTEXTO>_SCHEMA. Se dois workflows precisam de
// variações do mesmo schema (ex.: IMPL com/sem issue_number), manter o
// schema canônico + um helper `extendSchema(base, extra)` em vez de
// duplicar.

export const REVIEW_SCHEMA = {
  type: 'object',
  required: ['verdict', 'bugs', 'summary'],
  properties: {
    verdict: { type: 'string', enum: ['approve', 'needs_fixes', 'reject'] },
    bugs: {
      type: 'array',
      items: {
        type: 'object',
        required: ['file', 'description', 'severity'],
        properties: {
          file: { type: 'string' },
          line: { type: 'number' },
          description: { type: 'string' },
          severity: { type: 'string', enum: ['error', 'warn', 'info'] },
          fix: { type: 'string' },
        },
      },
    },
    summary: { type: 'string' },
  },
}

// agent-task (executor retorna essa estrutura após implementar)
export const EXECUTION_SCHEMA = {
  type: 'object',
  required: ['branch', 'commits', 'summary', 'files_changed', 'checks_passed'],
  properties: {
    branch: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
    files_changed: { type: 'array', items: { type: 'string' } },
    warnings: { type: 'array', items: { type: 'string' } },
    checks_passed: { type: 'boolean' },
  },
}

// implement-milestone-issues e prismanage-task (implementor retorna essa estrutura).
// issue_number NÃO está em `required` — o implement-milestone-issues pede como
// checagem de sanidade contra cross-talk entre issues da série, mas é opcional
// pro prismanage-task (que já sabe o número).
export const IMPL_SCHEMA = {
  type: 'object',
  required: ['ok', 'branch', 'commits', 'files_changed'],
  properties: {
    ok: { type: 'boolean' },
    issue_number: { type: 'number' },
    branch: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    files_changed: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
    message: { type: 'string' },
  },
}

// plan-milestone: geração do milestone (CLI milestone-from-spec)
export const GEN_SCHEMA = {
  type: 'object',
  required: ['milestone_number', 'title'],
  properties: {
    milestone_number: { type: 'number' },
    title: { type: 'string' },
  },
}

// plan-milestone: criação das issues-playbook
export const PLAN_SCHEMA = {
  type: 'object',
  required: ['umbrella_issue', 'issues'],
  properties: {
    umbrella_issue: { type: 'number' },
    issues: { type: 'array', items: { type: 'number' } },
    notes: { type: 'string' },
  },
}

// plan-milestone: verificação de cobertura
export const VERIFY_SCHEMA = {
  type: 'object',
  required: ['ears_ok', 'playbook_ok', 'queue_ready'],
  properties: {
    ears_ok: { type: 'boolean' },
    playbook_ok: { type: 'boolean' },
    queue_ready: { type: 'boolean' },
    problems: { type: 'array', items: { type: 'string' } },
  },
}

// implement-milestone-issues: descoberta do milestone + issues
export const DISCOVERY_SCHEMA = {
  type: 'object',
  required: ['milestone_number', 'milestone_title', 'issues'],
  properties: {
    milestone_number: { type: 'number' },
    milestone_title: { type: 'string' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['number', 'title'],
        properties: {
          number: { type: 'number' },
          title: { type: 'string' },
        },
      },
    },
  },
}

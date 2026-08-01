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
    // `message` é opcional — o prismanage-task (review com publicação) pede um
    // recado livre ao orquestrador além do summary estruturado; os demais
    // workflows ignoram. Promovido a canônico (antes só na cópia do
    // prismanage-task) para não bifurcar o schema de review.
    message: { type: 'string' },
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
    // `body` NÃO faz parte do schema — é lido no caminho comum (roster 0/1
    // papel) só pelo github-implementor via `check packet`, nunca por este
    // script. Buscar/schematizar o body de TODAS as issues do milestone aqui
    // era desperdício puro (custo escala com o tamanho do milestone). O único
    // consumidor real (classificação multi-papel) busca o body JUST-IN-TIME,
    // só da issue sendo classificada.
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

// ── helpers de composição ────────────────────────────────────────────────────
//
// Dois workflows precisam de variações de um schema canônico (ex.: IMPL com
// `issue_number` obrigatório no implement-milestone, opcional no
// prismanage-task). Em vez de duplicar o schema inteiro, compõe-se a variação
// sobre o canônico — a fonte única continua sendo o schema base.

/**
 * Retorna um schema NOVO (não muta `base`) com `extra` mesclado sobre `base`.
 * `required` e `properties` são combinados (união); demais chaves de `extra`
 * sobrescrevem as de `base`. Uso típico:
 *   extendSchema(IMPL_SCHEMA, { required: ['issue_number'] })
 */
export function extendSchema(base, extra = {}) {
  const { required: extraRequired = [], properties: extraProperties = {}, ...extraRest } = extra
  return {
    ...base,
    ...extraRest,
    required: [...(base.required ?? []), ...extraRequired],
    properties: { ...(base.properties ?? {}), ...extraProperties },
  }
}

/**
 * Factory do schema de classificação de papel (CLASSIFY_SCHEMA). O enum é
 * DINÂMICO — construído em runtime a partir do roster de papéis de implementor
 * (`agent check roster --role-group implementor`), que varia por configuração.
 * Por isso é uma factory (não uma constante): cada chamada produz o schema com
 * o enum dos papéis disponíveis naquele momento. `roles` = itens do roster
 * (objetos com campo `role`).
 */
export function classifySchema(roles) {
  return {
    type: 'object',
    required: ['role'],
    properties: { role: { type: 'string', enum: roles.map(r => r.role) } },
  }
}

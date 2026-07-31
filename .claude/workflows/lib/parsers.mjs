// Pure functions de parsing — extraídas de prismanage-task.mjs e
// implement-milestone-issues.mjs. Sem efeitos colaterais, sem dependência
// do harness (args/agent/sh). Testáveis isoladamente.
//
// Contrato: retornam null/undefined quando não conseguem extrair (nunca
// lançam em input mal-formado — são tolerantes a falhas por design, porque
// o caller lida com output antigo de CLI).

/**
 * JSON.parse tolerante — null/undefined/str inválida viram null, nunca throw.
 * Motivo: CLI pode retornar output não-JSON (warning no stdout, erro 503, etc.)
 */
export function safeJsonParse(raw) {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * Extrai o primeiro resultado de um envelope `prismanage` — `results[0]` —
 * ou retorna o próprio payload quando não vem em envelope. Alguns comandos
 * retornam `{ results: [...] }`, outros retornam o objeto direto.
 */
export function firstResult(payload) {
  return payload?.results?.[0] ?? payload
}

/**
 * Lê issue_number de uma resposta de sync start / check. Prioriza o campo
 * estruturado `issue_number`; fallback pra regex em `message` ("#123").
 */
export function readIssueNumber(data) {
  if (Number.isFinite(data?.issue_number)) return Number(data.issue_number)
  const m = String(data?.message ?? '').match(/#(\d+)/)
  return m ? Number(m[1]) : null
}

/**
 * Lê branch de uma resposta de sync start. Prioriza o campo estruturado
 * `branch`; fallback pra regex em `message` ("branch feat/issue-1 criada").
 */
export function readBranch(data) {
  if (data?.branch) return String(data.branch)
  const m = String(data?.message ?? '').match(/branch\s+(\S+)/i)
  return m ? m[1] : null
}

/**
 * Lê pr_number de uma resposta de sync pr. Prioriza o campo estruturado
 * `pr_number`; fallback pra URL em `details` ("PR: https://.../pull/42").
 */
export function readPrNumber(data) {
  if (Number.isFinite(data?.pr_number)) return Number(data.pr_number)
  const line = Array.isArray(data?.details)
    ? data.details.find(d => /PR:\s*https?:\/\/\S+\/pull\/\d+/.test(String(d)))
    : null
  const m = line ? String(line).match(/\/pull\/(\d+)/) : null
  return m ? Number(m[1]) : null
}

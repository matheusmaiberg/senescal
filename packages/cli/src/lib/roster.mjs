/**
 * lib/roster.mjs — Identidade VISUAL de núcleo por papel (fonte única).
 *
 * Dono de: color (chip do subagente), claudeAgent (basename do .md de spawn)
 * e kind (llm = subagente Claude Code; gate = nó determinístico sh()).
 * NÃO é dono de: modelo (github/lib/actors.mjs) nem nome/voz/credenciais
 * (agents.personas do config do projeto — ver lib/personas.mjs, cujo
 * invariante "núcleo sem nomes reais" este arquivo preserva).
 *
 * Camada 0: sem dependências internas (importável sem config carregado).
 */

/**
 * @typedef {object} RosterEntry
 * @property {string} color - cor do chip no frontmatter do agent .md
 * @property {string|null} claudeAgent - basename do .md em templates/claude/agents (null = sem subagente)
 * @property {'llm'|'gate'} kind - llm: subagente Claude Code; gate: nó determinístico
 */

/** @type {Readonly<Record<string, Readonly<RosterEntry>>>} */
export const ROSTER = Object.freeze({
  'orquestrador': Object.freeze({ color: 'blue',   claudeAgent: 'prismanage-orchestrator', kind: 'llm' }),
  'spec-planner': Object.freeze({ color: 'cyan',   claudeAgent: 'spec-planner',            kind: 'llm' }),
  'test-author':  Object.freeze({ color: 'orange', claudeAgent: 'test-author',             kind: 'llm' }),
  'implementor':  Object.freeze({ color: 'purple', claudeAgent: 'github-implementor',      kind: 'llm' }),
  'pr-reviewer':  Object.freeze({ color: 'red',    claudeAgent: 'pr-reviewer',             kind: 'llm' }),
  'quality-gate': Object.freeze({ color: 'green',  claudeAgent: null,                      kind: 'gate' }),
});

/**
 * @param {string} role
 * @returns {Readonly<RosterEntry>|null}
 */
export function getRosterEntry(role) {
  return Object.prototype.hasOwnProperty.call(ROSTER, role) ? ROSTER[role] : null;
}

/**
 * Papel dono de um agent .md (para o instalador casar template ↔ roster).
 * @param {string} claudeAgent - basename sem extensão (ex.: "pr-reviewer")
 * @returns {string|null}
 */
export function findRoleByClaudeAgent(claudeAgent) {
  if (claudeAgent == null) return null;
  for (const [role, entry] of Object.entries(ROSTER)) {
    if (entry.claudeAgent === claudeAgent) return role;
  }
  return null;
}

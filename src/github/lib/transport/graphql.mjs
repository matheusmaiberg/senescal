/**
 * github/lib/transport/graphql.mjs — Camada de transporte GraphQL
 *
 * Isola toda execução de processo para chamadas GraphQL ao GitHub API.
 * Usa ghCli/sh de lib/sh.mjs (spawnSync com array de args — sem interpolação).
 *
 * Funções exportadas:
 *   execGraphQL(query, vars)          — `gh api graphql --input -`
 *   execGraphQLSubIssues(query, vars) — curl com header GraphQL-Features: sub_issues
 */

import { ghCli, ghCliAsync, sh } from '../sh.mjs';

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
    const result = ghCli(['api', 'graphql', '--input', '-'], { input: payload, timeout: 30000 });
    return JSON.parse(result);
  } catch (err) {
    throw new Error(`GraphQL error: ${err.message}`);
  }
}

// ─── execGraphQLSubIssues ────────────────────────────────────────────────────

/**
 * Executa uma query/mutation GraphQL via `gh api graphql` de forma assíncrona.
 *
 * @param {string} query
 * @param {object} variables
 * @returns {Promise<object>}
 */
export async function execGraphQLAsync(query, variables = {}) {
  const payload = JSON.stringify({ query, variables });
  try {
    const result = await ghCliAsync(['api', 'graphql', '--input', '-'], { input: payload, timeout: 30000 });
    return JSON.parse(result);
  } catch (err) {
    throw new Error(`GraphQL error: ${err.message}`);
  }
}

/**
 * Executa query/mutation com o header `GraphQL-Features: sub_issues`.
 * Usa curl porque `gh api` não suporta esse header experimental.
 *
 * @param {string} query
 * @param {object} variables
 * @returns {object}
 */
export function execGraphQLSubIssues(query, variables = {}) {
  const token = ghCli(['auth', 'token'], { timeout: 5000 });
  const payload = JSON.stringify({ query, variables });

  const result = sh('curl', [
    '-s',
    '-X', 'POST',
    'https://api.github.com/graphql',
    '-H', `Authorization: Bearer ${token}`,
    '-H', 'Content-Type: application/json',
    '-H', 'GraphQL-Features: sub_issues',
    '-d', payload,
  ], { timeout: 30000 });

  return JSON.parse(result);
}

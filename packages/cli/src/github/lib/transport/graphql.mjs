/**
 * github/lib/transport/graphql.mjs — Camada de transporte GraphQL
 *
 * Isola toda execucao de processo para chamadas GraphQL ao GitHub API.
 * Usa ghCli/sh de lib/sh.mjs (spawnSync com array de args — sem interpolacao).
 *
 * Funcoes exportadas:
 *   execGraphQL(query, vars)          — `gh api graphql --input -`
 *   execGraphQLSubIssues(query, vars) — curl com header GraphQL-Features: sub_issues
 */

import { ghCli, ghCliAsync, sh } from '../sh.mjs';
import { requireToken } from '../auth.mjs';

// ─── helpers ─────────────────────────────────────────────────────────────────

function parseJson(label, text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${label}: resposta nao e JSON valido: ${err.message}`);
  }
}

function assertNoGraphQLErrors(label, data) {
  if (!data) {
    throw new Error(`${label}: resposta vazia`);
  }
  if (Array.isArray(data.errors) && data.errors.length > 0) {
    const messages = data.errors.map(e => e.message).join('; ');
    throw new Error(`${label}: ${messages}`);
  }
  return data;
}

// ─── execGraphQL ─────────────────────────────────────────────────────────────

/**
 * Executa uma query/mutation GraphQL via `gh api graphql`.
 *
 * @param {string} query
 * @param {object} variables
 * @returns {object} — resposta JSON completa (data + errors)
 * @throws {Error} se o comando falhar ou retornar erros GraphQL
 */
export function execGraphQL(query, variables = {}) {
  const payload = JSON.stringify({ query, variables });
  try {
    const result = ghCli(['api', 'graphql', '--input', '-'], { input: payload, timeout: 30000 });
    const data = parseJson('GraphQL', result);
    return assertNoGraphQLErrors('GraphQL', data);
  } catch (err) {
    throw new Error(`GraphQL error: ${err.message}`);
  }
}

// ─── execGraphQLAsync ────────────────────────────────────────────────────────

/**
 * Executa uma query/mutation GraphQL via `gh api graphql` de forma assincrona.
 *
 * @param {string} query
 * @param {object} variables
 * @returns {Promise<object>}
 */
export async function execGraphQLAsync(query, variables = {}) {
  const payload = JSON.stringify({ query, variables });
  try {
    const result = await ghCliAsync(['api', 'graphql', '--input', '-'], { input: payload, timeout: 30000 });
    const data = parseJson('GraphQL', result);
    return assertNoGraphQLErrors('GraphQL', data);
  } catch (err) {
    throw new Error(`GraphQL error: ${err.message}`);
  }
}

/**
 * Executa query/mutation com o header `GraphQL-Features: sub_issues`.
 * Usa curl porque `gh api` nao suporta esse header experimental.
 *
 * Valida erros HTTP (curl so retorna body se HTTP 2xx porque usamos -f implicito
 * via -s? Nao: curl -s nao falha em 4xx. Adicionamos -f/--fail para falhar em 4xx/5xx).
 *
 * @param {string} query
 * @param {object} variables
 * @returns {object}
 */
export function execGraphQLSubIssues(query, variables = {}) {
  // requireToken() cacheia o resultado por processo — evita spawn duplo de gh auth token.
  const auth = requireToken();
  if (!auth.ok) throw new Error(`execGraphQLSubIssues: ${auth.error}`);
  const token = auth.token;
  const payload = JSON.stringify({ query, variables });

  const result = sh('curl', [
    '-s',
    '-f',
    '-X', 'POST',
    'https://api.github.com/graphql',
    '-H', `Authorization: Bearer ${token}`,
    '-H', 'Content-Type: application/json',
    '-H', 'GraphQL-Features: sub_issues',
    '-d', payload,
  ], { timeout: 30000 });

  const data = parseJson('GraphQL sub_issues', result);
  return assertNoGraphQLErrors('GraphQL sub_issues', data);
}

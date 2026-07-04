/**
 * lib/github-secrets.mjs — Helpers para GitHub repository/environment secrets.
 *
 * Nunca loga valores de secrets.
 */

import { sh, shAsync } from '../github/lib/sh.mjs';

/**
 * Garante que um environment existe no repositório GitHub.
 * Se não existir, cria via gh api PUT.
 *
 * @param {string} envName — nome do environment (ex: production)
 * @param {{ owner: string, repo: string }} repo
 * @returns {{ ok: boolean, created: boolean, error?: string }}
 */
export function ensureGitHubEnvironment(envName, repo) {
  const path = `repos/${repo.owner}/${repo.repo}/environments/${envName}`;
  try {
    sh('gh', ['api', path, '--method', 'GET', '--jq', '.name'], { timeout: 15_000 });
    return { ok: true, created: false };
  } catch {
    try {
      sh('gh', ['api', path, '--method', 'PUT', '--input', '-'], {
        timeout: 15_000,
        input: JSON.stringify({ wait_timer: 0 }),
      });
      return { ok: true, created: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
}

/**
 * Retorna comando (string) para setar um secret no GitHub environment.
 *
 * @param {string} key
 * @param {string} envName
 * @returns {string}
 */
export function githubSecretCommand(key, envName) {
  return `gh secret set ${key} --env ${envName} --body "<${key}>"`;
}

/**
 * Seta um secret no GitHub environment via gh CLI.
 * O valor é enviado via stdin para evitar exposição em argv/ps.
 *
 * @param {string} key
 * @param {string} value
 * @param {string} envName
 * @param {{ cwd?: string }} [opts]
 */
export function setGitHubSecret(key, value, envName, opts = {}) {
  sh('gh', ['secret', 'set', key, '--env', envName], { ...opts, input: value, timeout: 15_000 });
}

/**
 * Seta um secret no GitHub environment de forma assíncrona.
 *
 * @param {string} key
 * @param {string} value
 * @param {string} envName
 * @param {{ cwd?: string }} [opts]
 * @returns {Promise<void>}
 */
export async function setGitHubSecretAsync(key, value, envName, opts = {}) {
  await shAsync('gh', ['secret', 'set', key, '--env', envName], { ...opts, input: value, timeout: 15_000 });
}

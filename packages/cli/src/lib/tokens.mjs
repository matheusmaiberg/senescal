/**
 * lib/tokens.mjs — Validação de credenciais (fonte única)
 *
 * Consumida por setup/check/tokens (preflight geral) e release/lib/ready
 * (gate de release). Cada check é barato (1 chamada) e devolve shape uniforme:
 * { name, ok, detail, fix?, optional? }.
 */

import { requireToken } from '../github/lib/auth.mjs';
import { sh, ghCli, shAsync, ghCliAsync } from '../github/lib/sh.mjs';
import { resolvePersonas } from '../github/lib/github.mjs';
import { readDotEnv } from './env-loader.mjs';
import { validatePersona } from './personas.mjs';

export { readDotEnv } from './env-loader.mjs';

/** Resolve o NPM_TOKEN: process.env → .env da raiz → null. */
export function resolveNpmToken(root) {
  return process.env.NPM_TOKEN ?? readDotEnv(root).NPM_TOKEN ?? null;
}

export function checkGh() {
  const auth = requireToken();
  if (!auth.ok) return { name: 'gh', ok: false, detail: auth.error, fix: 'gh auth login' };
  try {
    const login = ghCli(['api', 'user', '--jq', '.login'], { timeout: 10000 });
    return { name: 'gh', ok: true, detail: `autenticado como ${login}`, login };
  } catch (err) {
    return { name: 'gh', ok: false, detail: `token presente mas inválido: ${err.message.split('\n')[0]}`, fix: 'gh auth refresh' };
  }
}

/**
 * Contraparte assíncrona de checkGh() — mesmo shape de retorno.
 * Feita para rodar concorrente com checkNpmAsync() no preflight (setup/check),
 * cortando a latência de ~1,3s para <0,9s. Não reutiliza getAuthenticatedLogin()
 * (github.mjs): aquele é síncrono+cacheado para o diário, e roteá-lo aqui
 * reintroduziria a serialização que estamos eliminando.
 */
export async function checkGhAsync() {
  const auth = requireToken();
  if (!auth.ok) return { name: 'gh', ok: false, detail: auth.error, fix: 'gh auth login' };
  try {
    const login = await ghCliAsync(['api', 'user', '--jq', '.login'], { timeout: 10000 });
    return { name: 'gh', ok: true, detail: `autenticado como ${login}`, login };
  } catch (err) {
    // prefixo shAsync( → sh( : o detail é contrato de output (byte-idêntico à
    // versão síncrona); o transporte não pode vazar para o usuário.
    const firstLine = err.message.split('\n')[0].replace(/^shAsync\(/, 'sh(');
    return { name: 'gh', ok: false, detail: `token presente mas inválido: ${firstLine}`, fix: 'gh auth refresh' };
  }
}

/**
 * Valida os tokens (env vars) das personas configuradas em agents.personas.
 * Sem nenhuma persona configurada, retorna um único item `optional:true` (o
 * projeto opera em single-identity, comportamento de hoje — não é um erro).
 *
 * @returns {Array<{name: string, ok: boolean, detail: string, fix?: string|null, optional?: boolean}>}
 */
export function checkPersonaTokens() {
  const personas = resolvePersonas();
  const roles = Object.keys(personas);

  if (roles.length === 0) {
    return [{
      name: 'personas', ok: true,
      detail: 'agents.personas não configurado (comportamento single-identity)',
      optional: true,
    }];
  }

  return roles.map((role) => {
    const persona = personas[role];
    try {
      validatePersona(role, persona);
    } catch (err) {
      return {
        name: `persona:${role}`, ok: false,
        detail: err.message,
        fix: 'preencha agents.personas no manage.config.json',
      };
    }
    if (!persona.tokenEnv) {
      return {
        name: `persona:${role}`, ok: true,
        detail: `persona leve (${persona.name}) — assina pelo nome, posta com a sessão gh do dono`,
        optional: true,
      };
    }
    const has = !!process.env[persona.tokenEnv];
    return {
      name: `persona:${role}`, ok: has,
      detail: has ? `${persona.tokenEnv} presente (${persona.name})` : `${persona.tokenEnv} ausente`,
      fix: has ? null : `defina ${persona.tokenEnv} no .env ou nos secrets de CI`,
    };
  });
}

export function checkNpm(root, { optional = true } = {}) {
  const token = resolveNpmToken(root);
  if (!token) {
    return { name: 'npm', ok: false, detail: 'NPM_TOKEN ausente (env e .env)', fix: 'adicione NPM_TOKEN=... ao .env da raiz', optional };
  }
  try {
    const raw = sh('curl', [
      '-s', '-f',
      'https://registry.npmjs.org/-/whoami',
      '-H', `Authorization: Bearer ${token}`,
    ], { timeout: 10000 });
    const who = JSON.parse(raw)?.username;
    return { name: 'npm', ok: !!who, detail: who ? `autenticado como ${who}` : 'resposta sem username', fix: who ? null : 'rotacione o token no npmjs.com', username: who };
  } catch {
    return { name: 'npm', ok: false, detail: 'token rejeitado pelo registry', fix: 'rotacione o token no npmjs.com' };
  }
}

/**
 * Contraparte assíncrona de checkNpm() — mesmo shape de retorno (incl. `optional`).
 * Roda concorrente com checkGhAsync() no preflight. A versão síncrona permanece
 * para release/lib/ready (gate de release, em série por contrato).
 */
export async function checkNpmAsync(root, { optional = true } = {}) {
  const token = resolveNpmToken(root);
  if (!token) {
    return { name: 'npm', ok: false, detail: 'NPM_TOKEN ausente (env e .env)', fix: 'adicione NPM_TOKEN=... ao .env da raiz', optional };
  }
  try {
    const raw = await shAsync('curl', [
      '-s', '-f',
      'https://registry.npmjs.org/-/whoami',
      '-H', `Authorization: Bearer ${token}`,
    ], { timeout: 10000 });
    const who = JSON.parse(raw)?.username;
    return { name: 'npm', ok: !!who, detail: who ? `autenticado como ${who}` : 'resposta sem username', fix: who ? null : 'rotacione o token no npmjs.com', username: who };
  } catch {
    return { name: 'npm', ok: false, detail: 'token rejeitado pelo registry', fix: 'rotacione o token no npmjs.com' };
  }
}

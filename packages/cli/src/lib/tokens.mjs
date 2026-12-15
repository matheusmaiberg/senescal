/**
 * lib/tokens.mjs — Validação de credenciais (fonte única)
 *
 * Consumida por setup/check/tokens (preflight geral) e release/lib/ready
 * (gate de release). Cada check é barato (1 chamada) e devolve shape uniforme:
 * { name, ok, detail, fix?, optional? }.
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';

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

/**
 * Detectivo read-only: subagentes (Agent SDK) usam o modelo default
 * claude-sonnet-4-5 salvo remapeamento ANTHROPIC_DEFAULT_SONNET_MODEL no env
 * do .claude/settings.json — inexistente em provider não-Anthropic.
 * Nunca escreve arquivo. Root não-string/vazio → resultado "ausente/pulado";
 * valores só-espaços (SONNET/BASE_URL, settings ou env) tratados como ausentes.
 *
 * @returns {{name: string, ok: boolean, detail: string, fix?: string, optional?: boolean}}
 */
export function checkSettingsProviderEnv(root, env = process.env) {
  const name = 'settings:provider-env';
  if (typeof root !== 'string' || root.length === 0) {
    return { name, ok: true, optional: true, detail: 'settings.json ausente — check de provider env pulado' };
  }
  const settingsPath = nodePath.join(root, '.claude', 'settings.json');

  if (!fsSync.existsSync(settingsPath)) {
    return { name, ok: true, optional: true, detail: 'settings.json ausente — check de provider env pulado' };
  }

  let parsed;
  try {
    parsed = JSON.parse(fsSync.readFileSync(settingsPath, 'utf8'));
  } catch (err) {
    const code = err?.code ?? err?.name ?? 'erro';
    return {
      name, ok: false,
      detail: `settings.json ilegível ou inválido (${code})`,
      fix: 'corrija o .claude/settings.json e rode de novo',
    };
  }

  const envSettings = parsed?.env ?? {};
  const nonEmptyTrimmed = (value) => (typeof value === 'string' && value.trim().length > 0 ? value.trim() : null);
  const hasSonnet = nonEmptyTrimmed(envSettings.ANTHROPIC_DEFAULT_SONNET_MODEL) !== null;

  const settingsBaseUrl = nonEmptyTrimmed(envSettings.ANTHROPIC_BASE_URL);
  const envBaseUrl = nonEmptyTrimmed(env?.ANTHROPIC_BASE_URL);
  const baseUrl = settingsBaseUrl ?? envBaseUrl;

  if (hasSonnet) {
    return { name, ok: true, detail: 'settings.json com ANTHROPIC_DEFAULT_SONNET_MODEL' };
  }

  if (baseUrl) {
    const url = baseUrl.toLowerCase();
    let detected;
    if (url.includes('aliyuncs')) detected = 'qwen';
    else if (url.includes('openai')) detected = 'openai';
    else if (url.includes('google')) detected = 'gemini';
    else if (url.includes('3456') || url.includes('ccr')) detected = 'ccr';
    else {
      detected = 'custom';
      try {
        const hostname = new URL(baseUrl).hostname;
        if (hostname) detected = `custom (${hostname})`;
      } catch { /* URL não parseável — mantém 'custom' */ }
    }
    return {
      name, ok: false,
      detail: `settings.json sem ANTHROPIC_DEFAULT_SONNET_MODEL (provider ${detected} via ANTHROPIC_BASE_URL) — subagentes usarão o modelo default claude-sonnet-4-5, inexistente nesse provider`,
      fix: 'adicione "ANTHROPIC_DEFAULT_SONNET_MODEL": "<modelo-do-provider>" ao bloco env do .claude/settings.json',
    };
  }

  return {
    name, ok: true, optional: true,
    detail: 'settings.json sem provider env — se usar provider não-Anthropic, subagentes podem falhar com "Model not exist"; adicione ANTHROPIC_DEFAULT_SONNET_MODEL ao env',
  };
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

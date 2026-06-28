/**
 * wrangler/lib/wrangler.mjs — Helpers para detectar e invocar a CLI do wrangler.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import nodePath from 'node:path';
import { run, runAsync } from '../../lib/run.mjs';

const CANDIDATES = [
  { program: 'wrangler', hasPrefix: false },
  { program: 'npx', hasPrefix: true },
];
const WRANGLER_TIMEOUT_MS = 60_000;

function wranglerArgs(base, hasPrefix) {
  return hasPrefix ? ['--no-install', 'wrangler', ...base] : base;
}

/**
 * Encontra o comando wrangler disponível.
 * @param {string} cwd
 * @returns {{ program: string, hasPrefix: boolean, version: string }|null}
 */
export function findWrangler(cwd) {
  for (const { program, hasPrefix } of CANDIDATES) {
    try {
      const args = wranglerArgs(['--version'], hasPrefix);
      const res = run(program, args, { cwd, timeout: WRANGLER_TIMEOUT_MS });
      if (res.ok) return { program, hasPrefix, version: res.stdout };
    } catch { /* tenta próximo */ }
  }
  return null;
}

/**
 * Retorna informações de autenticação do wrangler (whoami).
 * @param {{ program: string, hasPrefix: boolean }} wrangler
 * @param {string} cwd
 * @returns {{ ok: boolean, account?: string, email?: string, raw: string }}
 */
export function whoami(wrangler, cwd) {
  try {
    const raw = run(wrangler.program, wranglerArgs(['whoami'], wrangler.hasPrefix), { cwd, timeout: WRANGLER_TIMEOUT_MS }).stdout;
    const account = raw.match(/([a-f0-9]{32})/i)?.[1];
    const email = raw.match(/([\w.+-]+@[\w.-]+\.\w+)/)?.[1];
    return { ok: true, account, email, raw };
  } catch (err) {
    return { ok: false, raw: err.stderr || err.message };
  }
}

/**
 * Lista deployments de preview do Pages (best-effort).
 * @param {{ program: string, hasPrefix: boolean }} wrangler
 * @param {string} cwd
 * @param {string} projectName
 * @returns {{ ok: boolean, deployments?: Array<{ url: string, branch: string, environment: string }>, raw: string }}
 */
export function listDeployments(wrangler, cwd, projectName) {
  try {
    const raw = run(
      wrangler.program,
      wranglerArgs(['pages', 'deployment', 'list', '--project-name', projectName, '--json'], wrangler.hasPrefix),
      { cwd, timeout: WRANGLER_TIMEOUT_MS }
    ).stdout;
    const deployments = JSON.parse(raw);
    return {
      ok: true,
      deployments: Array.isArray(deployments)
        ? deployments.map((d) => ({
            url: d.url || d.aliases?.[0] || '',
            branch: d.deployment_trigger?.metadata?.branch || d.branch || '',
            environment: d.environment || 'preview',
          }))
        : [],
      raw,
    };
  } catch (err) {
    return { ok: false, raw: err.stderr || err.message };
  }
}

/**
 * Verifica se existe sessão wrangler ativa no perfil do usuário.
 * O wrangler salva tokens em ~/.wrangler/config/cache.json (ou similar);
 * também aceita CLOUDFLARE_API_TOKEN / WRANGLER_API_TOKEN como env var.
 * @returns {{ hasSession: boolean, path: string, note: string, source: string }}
 */
export function detectLocalSession() {
  const cachePath = nodePath.join(homedir(), '.wrangler', 'config', 'cache.json');
  const tokenPath = nodePath.join(homedir(), '.wrangler', 'config', 'default.toml');

  if (existsSync(cachePath) || existsSync(tokenPath)) {
    return {
      hasSession: true,
      path: existsSync(cachePath) ? cachePath : tokenPath,
      source: 'file',
      note: 'Sessão wrangler ativa no perfil local (cache.json/token). prismanage reutiliza essa sessão; não copiamos cookies.',
    };
  }

  if (process.env.CLOUDFLARE_API_TOKEN || process.env.WRANGLER_API_TOKEN) {
    return {
      hasSession: true,
      path: '',
      source: 'env',
      note: 'Autenticação wrangler via variável de ambiente (CLOUDFLARE_API_TOKEN/WRANGLER_API_TOKEN).',
    };
  }

  return {
    hasSession: false,
    path: cachePath,
    source: 'none',
    note: 'Nenhuma sessão wrangler encontrada no perfil local. Rode `wrangler login` ou exporte CLOUDFLARE_API_TOKEN.',
  };
}

/**
 * Monta os argumentos do wrangler pages dev.
 * @param {{ program: string, hasPrefix: boolean }} wrangler
 * @param {object} opts
 * @param {string} opts.dir
 * @param {string} [opts.env]
 * @param {number|string} [opts.port]
 * @param {boolean} [opts.local]
 * @returns {string[]}
 */
export function buildDevArgs(wrangler, { dir, env, port, local }) {
  const base = ['pages', 'dev', dir];
  if (env) base.push('--env', env);
  if (port) base.push('--port', String(port));
  if (local) base.push('--local');
  return wranglerArgs(base, wrangler.hasPrefix);
}

/**
 * Monta os argumentos do wrangler pages deploy.
 * @param {{ program: string, hasPrefix: boolean }} wrangler
 * @param {object} opts
 * @param {string} opts.dir
 * @param {string} opts.projectName
 * @param {string} opts.branch
 * @param {string} [opts.env]
 * @returns {string[]}
 */
export function buildDeployArgs(wrangler, { dir, projectName, branch, env }) {
  const base = ['pages', 'deploy', dir, '--project-name', projectName, '--branch', branch];
  if (env) base.push('--env', env);
  return wranglerArgs(base, wrangler.hasPrefix);
}

/**
 * Encontra o comando wrangler disponível (assíncrono).
 * @param {string} cwd
 * @returns {Promise<{ program: string, hasPrefix: boolean, version: string }|null>}
 */
export async function findWranglerAsync(cwd) {
  for (const { program, hasPrefix } of CANDIDATES) {
    try {
      const res = await runAsync(program, wranglerArgs(['--version'], hasPrefix), { cwd, timeout: 15000 });
      if (res.ok) return { program, hasPrefix, version: res.stdout };
    } catch { /* tenta próximo */ }
  }
  return null;
}

/**
 * Retorna informações de autenticação do wrangler (assíncrono).
 * @param {{ program: string, hasPrefix: boolean }} wrangler
 * @param {string} cwd
 * @returns {Promise<{ ok: boolean, account?: string, email?: string, raw: string }>}
 */
export async function whoamiAsync(wrangler, cwd) {
  try {
    const res = await runAsync(wrangler.program, wranglerArgs(['whoami'], wrangler.hasPrefix), { cwd, timeout: 15000 });
    if (!res.ok) throw new Error(res.stderr);
    const raw = res.stdout;
    const account = raw.match(/([a-f0-9]{32})/i)?.[1];
    const email = raw.match(/([\w.+-]+@[\w.-]+\.\w+)/)?.[1];
    return { ok: true, account, email, raw };
  } catch (err) {
    return { ok: false, raw: err.stderr || err.message };
  }
}

/**
 * Executa um comando wrangler como processo filho (herdando stdio).
 * Útil para `wrangler pages dev` que precisa ficar interativo.
 * @param {{ program: string, hasPrefix: boolean }} wrangler
 * @param {string[]} args
 * @param {string} cwd
 * @returns {import('node:child_process').ChildProcess}
 */
export function spawnWrangler(wrangler, args, cwd) {
  return spawn(wrangler.program, wranglerArgs(args, wrangler.hasPrefix), {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
  });
}

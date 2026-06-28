/**
 * wrangler/lib/wrangler.mjs — Helpers para detectar e invocar a CLI do wrangler.
 */

import { execSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { exec } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import nodePath from 'node:path';

const CANDIDATES = ['wrangler', 'npx --no-install wrangler'];
const IS_WIN = process.platform === 'win32';

/**
 * Encontra o comando wrangler disponível.
 * @param {string} cwd
 * @returns {{ cmd: string, version: string }|null}
 */
export function findWrangler(cwd) {
  for (const cmd of CANDIDATES) {
    try {
      const version = execSync(`${cmd} --version`, {
        encoding: 'utf-8',
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 60000,
        shell: IS_WIN, // npx/wrangler são .cmd no Windows
      }).trim();
      return { cmd, version };
    } catch {
      // tenta próximo
    }
  }
  return null;
}

/**
 * Retorna informações de autenticação do wrangler (whoami).
 * @param {string} cmd
 * @param {string} cwd
 * @returns {{ ok: boolean, account?: string, email?: string, raw: string }}
 */
export function whoami(cmd, cwd) {
  try {
    const raw = execSync(`${cmd} whoami`, {
      encoding: 'utf-8',
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 60000,
      shell: IS_WIN,
    }).trim();
    const account = raw.match(/([a-f0-9]{32})/i)?.[1];
    const email = raw.match(/([\w.+-]+@[\w.-]+\.\w+)/)?.[1];
    return { ok: true, account, email, raw };
  } catch (err) {
    return { ok: false, raw: err.stderr || err.message };
  }
}

/**
 * Lista deployments de preview do Pages (best-effort).
 * @param {string} cmd
 * @param {string} cwd
 * @param {string} projectName
 * @returns {{ ok: boolean, deployments?: Array<{ url: string, branch: string, environment: string }>, raw: string }}
 */
export function listDeployments(cmd, cwd, projectName) {
  try {
    const raw = execSync(`${cmd} pages deployment list --project-name ${projectName} --json`, {
      encoding: 'utf-8',
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 60000,
      shell: IS_WIN,
    }).trim();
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
 * Monta o comando wrangler pages dev.
 * @param {string} cmd
 * @param {object} opts
 * @param {string} opts.dir
 * @param {string} [opts.env]
 * @param {number|string} [opts.port]
 * @param {boolean} [opts.local]
 * @returns {string}
 */
export function buildDevCommand(cmd, { dir, env, port, local }) {
  const parts = [cmd, 'pages', 'dev', dir];
  if (env) parts.push('--env', env);
  if (port) parts.push('--port', String(port));
  if (local) parts.push('--local');
  return parts.join(' ');
}

/**
 * Monta o comando wrangler pages deploy.
 * @param {string} cmd
 * @param {object} opts
 * @param {string} opts.dir
 * @param {string} opts.projectName
 * @param {string} opts.branch
 * @param {string} [opts.env]
 * @returns {string}
 */
export function buildDeployCommand(cmd, { dir, projectName, branch, env }) {
  const parts = [cmd, 'pages', 'deploy', dir, '--project-name', projectName, '--branch', branch];
  if (env) parts.push('--env', env);
  return parts.join(' ');
}

const execAsync = promisify(exec);

/**
 * Encontra o comando wrangler disponível (assíncrono).
 * @param {string} cwd
 * @returns {Promise<{ cmd: string, version: string }|null>}
 */
export async function findWranglerAsync(cwd) {
  for (const cmd of CANDIDATES) {
    try {
      const { stdout } = await execAsync(`${cmd} --version`, {
        cwd,
        timeout: 15000,
      });
      return { cmd, version: stdout.trim() };
    } catch {
      // tenta próximo
    }
  }
  return null;
}

/**
 * Retorna informações de autenticação do wrangler (assíncrono).
 * @param {string} cmd
 * @param {string} cwd
 * @returns {Promise<{ ok: boolean, account?: string, email?: string, raw: string }>}
 */
export async function whoamiAsync(cmd, cwd) {
  try {
    const { stdout } = await execAsync(`${cmd} whoami`, {
      cwd,
      timeout: 15000,
    });
    const raw = stdout.trim();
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
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} cwd
 * @returns {import('node:child_process').ChildProcess}
 */
export function spawnWrangler(cmd, args, cwd) {
  const [bin, ...prefix] = cmd.split(' ');
  return spawn(bin, [...prefix, ...args], {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

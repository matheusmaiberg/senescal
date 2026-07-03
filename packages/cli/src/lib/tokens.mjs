/**
 * lib/tokens.mjs — Validação de credenciais (fonte única)
 *
 * Consumida por setup/check/tokens (preflight geral) e release/lib/ready
 * (gate de release). Cada check é barato (1 chamada) e devolve shape uniforme:
 * { name, ok, detail, fix?, optional? }.
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { requireToken } from '../github/lib/auth.mjs';
import { sh, ghCli } from '../github/lib/sh.mjs';

/** Parser determinístico de .env (KEY=VALUE, sem expansão; # comenta). */
export function readDotEnv(root) {
  const path = join(root, '.env');
  if (!existsSync(path)) return {};
  const env = {};
  for (const line of readFileSync(path, 'utf-8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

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

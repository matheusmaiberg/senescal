/**
 * setup/check/tokens.mjs — Preflight de credenciais (barato, antes de qualquer operação)
 *
 * Valida TODOS os tokens de uma vez para a IA não perder tempo descobrindo
 * auth quebrada no meio de uma operação:
 *   - gh (GitHub CLI): token presente + scopes
 *   - npm: NPM_TOKEN do ambiente ou .env da raiz → GET /-/whoami no registry
 *
 * Comando: prismanage setup check tokens
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { requireToken } from '../../github/lib/auth.mjs';
import { sh, ghCli } from '../../github/lib/sh.mjs';

/** Parser determinístico de .env (KEY=VALUE, sem expansão; # comenta). */
function readDotEnv(root) {
  const path = join(root, '.env');
  if (!existsSync(path)) return {};
  const env = {};
  for (const line of readFileSync(path, 'utf-8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

function checkGh() {
  const auth = requireToken();
  if (!auth.ok) return { name: 'gh', ok: false, detail: auth.error, fix: 'gh auth login' };
  try {
    const login = ghCli(['api', 'user', '--jq', '.login'], { timeout: 10000 });
    return { name: 'gh', ok: true, detail: `autenticado como ${login}` };
  } catch (err) {
    return { name: 'gh', ok: false, detail: `token presente mas inválido: ${err.message.split('\n')[0]}`, fix: 'gh auth refresh' };
  }
}

function checkNpm(root) {
  const token = process.env.NPM_TOKEN ?? readDotEnv(root).NPM_TOKEN ?? null;
  if (!token) {
    return { name: 'npm', ok: false, detail: 'NPM_TOKEN ausente (env e .env)', fix: 'adicione NPM_TOKEN=... ao .env da raiz', optional: true };
  }
  try {
    const raw = sh('curl', [
      '-s', '-f',
      'https://registry.npmjs.org/-/whoami',
      '-H', `Authorization: Bearer ${token}`,
    ], { timeout: 10000 });
    const who = JSON.parse(raw)?.username;
    return { name: 'npm', ok: !!who, detail: who ? `autenticado como ${who}` : 'resposta sem username', fix: who ? null : 'rotacione o token no npmjs.com' };
  } catch {
    return { name: 'npm', ok: false, detail: 'token rejeitado pelo registry', fix: 'rotacione o token no npmjs.com' };
  }
}

export default {
  name: 'setup-check-tokens',
  description: 'Preflight de credenciais (gh + npm) — rode antes de operações para não perder tempo com auth quebrada',
  severity: 'error',
  when: ['manual'],
  supports_dry_run: false,
  usage: ['prismanage setup check tokens'],

  async run(ctx) {
    const { log, paths } = ctx;

    log.info('Validando credenciais…');
    const results = [checkGh(), checkNpm(paths.root)];

    const details = results.map((r) => `${r.ok ? '✓' : r.optional ? '·' : '✗'} ${r.name}: ${r.detail}${r.fix ? ` — fix: ${r.fix}` : ''}`);
    const broken = results.filter((r) => !r.ok && !r.optional);

    if (broken.length > 0) {
      return {
        ok: false,
        message: `${broken.length} credencial(is) quebrada(s): ${broken.map((r) => r.name).join(', ')}`,
        fix_hint: broken.map((r) => r.fix).filter(Boolean).join(' · '),
        details,
      };
    }

    return {
      ok: true,
      message: `Credenciais ok: ${results.filter((r) => r.ok).map((r) => r.name).join(', ')}${results.some((r) => !r.ok && r.optional) ? ' (npm opcional ausente)' : ''}`,
      details,
    };
  },
};

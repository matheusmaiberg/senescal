/**
 * setup/check/pocketbase — Diagnostica o PocketBase (motor de reservas/dados).
 *
 * Comando: prismanage setup check pocketbase
 *
 * Read-only (só sondagem). severity: 'error' — sem PB o site não roda.
 * PB_URL: env (PB_URL/VITE_PB_URL) → app/wrangler.toml → infra.pocketbase.url
 * (.prismanage/config.json). Sem host hardcoded — vazio = não configurado.
 * Auth de superuser (PB_SUPERUSER_*) é opcional aqui; se ausente, pula.
 */

import { readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { POCKETBASE } from '../../config/index.mjs';

async function probe(url, opts = {}, timeoutMs = 8000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ac.signal });
    let body = null;
    try { body = await res.json(); } catch { /* não-json */ }
    return { ok: res.ok, status: res.status, body };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally {
    clearTimeout(t);
  }
}

function resolvePbUrl(paths) {
  if (process.env.PB_URL) return process.env.PB_URL;
  if (process.env.VITE_PB_URL) return process.env.VITE_PB_URL;
  try {
    const toml = readFileSync(nodePath.join(paths.app, 'wrangler.toml'), 'utf-8');
    const m = toml.match(/PB_URL\s*=\s*"([^"]+)"/);
    if (m) return m[1];
  } catch { /* sem toml */ }
  return POCKETBASE.url || '';
}

export default {
  name: 'setup-check-pocketbase',
  description: 'Diagnostica o PocketBase (health, auth de superuser)',
  severity: 'error',
  when: ['manual'],

  async run(ctx) {
    const { paths } = ctx;
    const pbUrl = resolvePbUrl(paths).replace(/\/$/, '');

    const details = [];
    const problems = [];
    const hints = [];
    const ok = (m) => details.push(`✓ ${m}`);
    const bad = (m, hint) => { details.push(`✗ ${m}`); problems.push(m); if (hint) hints.push(hint); };
    const skip = (m) => details.push(`• ${m}`);

    if (!pbUrl) {
      bad('PB_URL não configurado', 'defina PB_URL/VITE_PB_URL no env, PB_URL em app/wrangler.toml, ou infra.pocketbase.url no .prismanage/config.json');
      return {
        ok: false,
        message: 'PB_URL não configurado',
        fix_hint: hints[0] ?? null,
        details,
        open_questions: [],
      };
    }

    ok(`PB_URL: ${pbUrl}`);

    // 1. Health (público)
    const health = await probe(`${pbUrl}/api/health`);
    if (health.ok || health.body?.code === 200) ok('PocketBase respondeu (/api/health)');
    else if (health.status) bad(`/api/health respondeu ${health.status}`, 'verifique se o PB está no ar no Coolify');
    else bad(`não alcançou o PocketBase (${health.error})`, 'verifique PB_URL e a rede/Coolify');

    // 2. Auth de superuser (opcional — só se houver credenciais)
    const email = process.env.PB_SUPERUSER_EMAIL;
    const pass = process.env.PB_SUPERUSER_PASSWORD;
    const token = process.env.PB_SUPERUSER_TOKEN || process.env.PB_ADMIN_TOKEN;
    if (token) {
      skip('superuser: token presente (validação completa fica no run/migrations)');
    } else if (email && pass) {
      const auth = await probe(`${pbUrl}/api/collections/_superusers/auth-with-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identity: email, password: pass }),
      });
      if (auth.ok && auth.body?.token) ok('superuser autentica');
      else bad(`superuser não autentica (${auth.status ?? auth.error})`, 'cheque PB_SUPERUSER_EMAIL/PASSWORD');
    } else {
      skip('superuser: pulado (sem PB_SUPERUSER_EMAIL/PASSWORD nem token)');
    }

    return {
      ok: problems.length === 0,
      message: problems.length === 0 ? `PocketBase ok (${pbUrl})` : `${problems.length} pendência(s) no PocketBase`,
      fix_hint: hints[0] ?? null,
      details,
      open_questions: [],
    };
  },
};

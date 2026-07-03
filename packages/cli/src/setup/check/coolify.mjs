/**
 * setup/check/coolify — Diagnostica o acesso ao Coolify (host do PocketBase/infra).
 *
 * Comando: prismanage setup check coolify
 *
 * Read-only (só sondagem). severity: 'error'.
 * COOLIFY_API_TOKEN (env). Base URL: env COOLIFY_BASE_URL → infra.coolify.baseUrl
 * (.prismanage/config.json). Sem host hardcoded — vazio = não configurado.
 */

import { COOLIFY } from '../../config/index.mjs';

async function probe(url, opts = {}, timeoutMs = 8000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ac.signal });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally {
    clearTimeout(t);
  }
}

export default {
  name: 'setup-check-coolify',
  description: 'Diagnostica o acesso ao Coolify (token + API + host)',
  severity: 'error',
  when: ['manual'],

  async run() {
    const base = COOLIFY.baseUrl.replace(/\/$/, '');
    const token = process.env.COOLIFY_API_TOKEN || '';

    const details = [];
    const problems = [];
    const hints = [];
    const ok = (m) => details.push(`✓ ${m}`);
    const bad = (m, hint) => { details.push(`✗ ${m}`); problems.push(m); if (hint) hints.push(hint); };

    if (!base) {
      bad('COOLIFY_BASE_URL não configurado', 'defina COOLIFY_BASE_URL no .env ou infra.coolify.baseUrl no .prismanage/config.json');
      return finalize();
    }
    ok(`base: ${base}`);

    if (!token) {
      bad('COOLIFY_API_TOKEN ausente', 'defina COOLIFY_API_TOKEN no .env (Coolify > Keys & Tokens)');
      return finalize();
    }
    ok('COOLIFY_API_TOKEN presente');

    const r = await probe(`${base}/api/v1/teams`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (r.ok) ok('API Coolify respondeu e o token é válido');
    else if (r.status === 401) bad('token Coolify inválido (401)', 'gere um novo token no Coolify');
    else if (r.status) bad(`API Coolify respondeu ${r.status}`, 'verifique o token/permissões');
    else bad(`não alcançou a API Coolify (${r.error})`, 'verifique COOLIFY_BASE_URL e a rede');

    return finalize();

    function finalize() {
      return {
        ok: problems.length === 0,
        message: problems.length === 0 ? 'Acesso ao Coolify ok' : `${problems.length} pendência(s) no acesso ao Coolify`,
        fix_hint: hints[0] ?? null,
        details,
        open_questions: [],
      };
    }
  },
};

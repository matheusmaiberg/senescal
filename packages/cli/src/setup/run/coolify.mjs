/**
 * setup/run/coolify — Valida o acesso e detecta/atualiza recursos no Coolify.
 *
 * Comando: senescal setup run coolify [--dry-run]
 *
 * Valida o token, lista os recursos e detecta o do PocketBase (reservas).
 * Se o recurso EXISTE: dispara um redeploy (efeito real). --dry-run só reporta.
 *
 * CRIAR um serviço novo do zero NÃO é feito às cegas: a API de criação do
 * Coolify pede payload específico (tipo, server, env) e provisionar errado
 * mexe na infra de produção. Isso fica como passo guiado (ver fix_hint).
 *
 * Base URL do Coolify: env COOLIFY_BASE_URL → infra.coolify.baseUrl
 * (manage.config.json). Sem host hardcoded.
 */

import { COOLIFY } from '../../config/index.mjs';
import { ConfigError, requireEnv } from '#lib/errors';

const PB_HINT = 'reservas';

async function api(base, path, token, opts = {}, timeoutMs = 12000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}${path}`, {
      ...opts,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(opts.headers || {}) },
      signal: ac.signal,
    });
    let body = null;
    try { body = await res.json(); } catch { /* não-json */ }
    return { ok: res.ok, status: res.status, body };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally {
    clearTimeout(t);
  }
}

export default {
  name: 'setup-run-coolify',
  description: 'Valida o Coolify e detecta/redeploya o recurso do PocketBase',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { args } = ctx;
    const { dryRun } = args;
    const base = COOLIFY.baseUrl.replace(/\/$/, '');
    const steps = [];

    if (!base) {
      return { ok: false, message: 'COOLIFY_BASE_URL não configurado', fix_hint: 'defina COOLIFY_BASE_URL no .env ou infra.coolify.baseUrl no .senescal/config.json', steps };
    }

    let token = '';
    try {
      token = requireEnv('COOLIFY_API_TOKEN');
    } catch (err) {
      if (!(err instanceof ConfigError)) throw err;
      return { ok: false, message: 'COOLIFY_API_TOKEN ausente', fix_hint: 'defina COOLIFY_API_TOKEN no .env', steps };
    }

    // 1. valida token
    const teams = await api(base, '/api/v1/teams', token);
    if (!teams.ok) {
      return {
        ok: false,
        message: `API Coolify não validou (${teams.status ?? teams.error})`,
        fix_hint: teams.status === 401 ? 'token inválido — gere outro no Coolify' : 'verifique COOLIFY_BASE_URL/rede',
        steps,
      };
    }
    steps.push('token Coolify válido');

    // 2. detecta o recurso do PocketBase
    const resources = (await api(base, '/api/v1/applications', token)).body;
    const services = (await api(base, '/api/v1/services', token)).body;
    const all = [
      ...(Array.isArray(resources) ? resources : []),
      ...(Array.isArray(services) ? services : []),
    ];
    const pb = all.find((r) =>
      [r?.name, r?.fqdn, r?.uuid].some((v) => String(v || '').toLowerCase().includes(PB_HINT)));

    if (!pb) {
      return {
        ok: false,
        message: `Recurso do PocketBase ("${PB_HINT}") não encontrado no Coolify`,
        fix_hint: 'crie o serviço PocketBase no painel do Coolify (criação via API exige payload verificado — não faço às cegas)',
        details: [...steps, `recursos vistos: ${all.length}`],
        steps,
      };
    }
    steps.push(`recurso PocketBase encontrado (${pb.name || pb.uuid})`);

    // 3. redeploy (efeito real) — só fora do dry-run
    if (dryRun) {
      steps.push(`[dry-run] dispararia redeploy de ${pb.uuid}`);
      return { ok: true, dry_run: true, message: 'Plano Coolify pronto', details: steps, steps };
    }

    const dep = await api(base, `/api/v1/deploy?uuid=${encodeURIComponent(pb.uuid)}`, token, { method: 'POST' });
    if (!dep.ok) {
      return { ok: false, message: `Falha ao disparar redeploy (${dep.status ?? dep.error})`, details: steps, steps };
    }
    steps.push('redeploy disparado');

    return { ok: true, dry_run: false, message: `Coolify: redeploy do PocketBase disparado`, details: steps, steps };
  },
};

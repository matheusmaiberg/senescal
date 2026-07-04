/**
 * lib/coolify.mjs — Cliente read-only para API Coolify v1.
 *
 * Nunca loga secrets. Valores sensíveis (passwords, tokens) são passados
 * adiante apenas para montar connection strings dentro do plugin consumidor.
 */

const DEFAULT_TIMEOUT_MS = 15_000;

function buildUrl(base, path) {
  const cleanBase = base.replace(/\/$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${cleanBase}${cleanPath}`;
}

async function api(base, path, token, opts = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(buildUrl(base, path), {
      ...opts,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(opts.headers || {}),
      },
      signal: ac.signal,
    });
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* não-json */
    }
    return { ok: res.ok, status: res.status, body };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally {
    clearTimeout(t);
  }
}

export async function listProjects(token, baseUrl) {
  const r = await api(baseUrl, '/api/v1/projects', token);
  if (!r.ok) return { ok: false, error: r.error || `status ${r.status}` };
  const projects = Array.isArray(r.body) ? r.body : [];
  return { ok: true, projects };
}

export async function getProjectByName(name, token, baseUrl) {
  const { ok, projects, error } = await listProjects(token, baseUrl);
  if (!ok) return { ok: false, error };
  const project = projects.find((p) => p?.name === name || p?.slug === name);
  if (!project) {
    return { ok: false, error: `projeto "${name}" não encontrado no Coolify` };
  }
  return { ok: true, project };
}

export async function listEnvironments(projectUuid, token, baseUrl) {
  const r = await api(baseUrl, `/api/v1/projects/${encodeURIComponent(projectUuid)}/environments`, token);
  if (!r.ok) return { ok: false, error: r.error || `status ${r.status}` };
  return { ok: true, environments: Array.isArray(r.body) ? r.body : [] };
}

export async function getEnvironmentByName(projectUuid, name, token, baseUrl) {
  const { ok, environments, error } = await listEnvironments(projectUuid, token, baseUrl);
  if (!ok) return { ok: false, error };
  const env = environments.find((e) => e?.name === name || e?.slug === name);
  if (!env) return { ok: false, error: `environment "${name}" não encontrado no projeto` };
  return { ok: true, environment: env };
}

async function listAll(token, baseUrl, path) {
  const r = await api(baseUrl, path, token);
  if (!r.ok) return { ok: false, error: r.error || `status ${r.status}` };
  return { ok: true, items: Array.isArray(r.body) ? r.body : [] };
}

/**
 * Lista todos os recursos (aplicações, databases, services) de um projeto,
 * opcionalmente filtrados por environment_name.
 */
export async function listProjectResources(projectUuid, environmentName, token, baseUrl) {
  const [apps, dbs, services] = await Promise.all([
    listAll(token, baseUrl, '/api/v1/applications'),
    listAll(token, baseUrl, '/api/v1/databases'),
    listAll(token, baseUrl, '/api/v1/services'),
  ]);

  if (!apps.ok) return { ok: false, error: apps.error };
  if (!dbs.ok) return { ok: false, error: dbs.error };
  if (!services.ok) return { ok: false, error: services.error };

  const belongs = (item) => {
    if (item?.project_uuid !== projectUuid) return false;
    if (!environmentName) return true;
    return item?.environment_name === environmentName;
  };

  const resources = [
    ...apps.items.filter(belongs).map((i) => ({ ...i, kind: 'application' })),
    ...dbs.items.filter(belongs).map((i) => ({ ...i, kind: 'database' })),
    ...services.items.filter(belongs).map((i) => ({ ...i, kind: 'service' })),
  ];

  return { ok: true, resources };
}

/**
 * Encontra um recurso cujo nome combine com algum dos hints (case-insensitive).
 * Se houver múltiplos matches, retorna o primeiro.
 */
export function findResourceByType(resources, hints) {
  for (const hint of hints) {
    const found = resources.find((r) =>
      [r?.name, r?.slug, r?.human_name, r?.description]
        .filter(Boolean)
        .some((s) => String(s).toLowerCase().includes(hint.toLowerCase()))
    );
    if (found) return found;
  }
  return null;
}

/**
 * Obtém detalhes de uma database (inclui credenciais).
 * Requer token com permissão read:sensitive.
 */
export async function getDatabaseDetails(uuid, token, baseUrl) {
  const r = await api(baseUrl, `/api/v1/databases/${encodeURIComponent(uuid)}`, token, {}, 20_000);
  if (!r.ok) return { ok: false, error: r.error || `status ${r.status}` };
  return { ok: true, details: r.body };
}

/**
 * Monta uma connection string PostgreSQL a partir dos detalhes da database.
 * Aceita shapes comuns da API Coolify.
 */
export function buildPostgresUrl(details) {
  const host = details?.host || details?.internal_db_host || details?.database_host;
  const port = details?.port || details?.internal_db_port || details?.database_port || 5432;
  const user = details?.username || details?.db_user || details?.database_user;
  const pass = details?.password || details?.db_password || details?.database_password;
  const db = details?.database || details?.db_name || details?.database_name || details?.name;

  if (!host || !user || !pass || !db) {
    return { ok: false, error: 'database details incompletos (host/user/pass/db)' };
  }

  const safePass = encodeURIComponent(String(pass));
  const safeUser = encodeURIComponent(String(user));
  const url = `postgresql://${safeUser}:${safePass}@${host}:${port}/${db}?schema=public`;
  return { ok: true, url };
}

/**
 * Retorna a URL pública de uma aplicação/serviço a partir do FQDN.
 */
export function getResourceUrl(resource) {
  const fqdn = resource?.fqdn;
  if (!fqdn) return { ok: false, error: 'resource não possui fqdn' };
  const normalized = String(fqdn).startsWith('http') ? fqdn : `https://${fqdn}`;
  return { ok: true, url: normalized.replace(/\/$/, '') };
}

/**
 * Atualiza environment variables de um resource em bulk.
 * kind deve ser 'application', 'service' ou 'database'.
 *
 * Payload Coolify: { data: [{ key, value, is_runtime, is_buildtime, is_literal }] }
 */
export async function bulkUpdateEnvVars(resourceUuid, kind, variables, token, baseUrl) {
  const plural =
    kind === 'application' ? 'applications' :
    kind === 'database' ? 'databases' :
    kind === 'service' ? 'services' :
    `${kind}s`;

  const payload = {
    data: Object.entries(variables).map(([key, value]) => ({
      key,
      value: String(value),
      is_runtime: true,
      is_buildtime: false,
      is_literal: true,
      is_multiline: false,
    })),
  };

  const r = await api(
    baseUrl,
    `/api/v1/${plural}/${encodeURIComponent(resourceUuid)}/envs/bulk`,
    token,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) },
    20_000
  );

  if (!r.ok) return { ok: false, error: r.error || `status ${r.status}` };
  return { ok: true };
}

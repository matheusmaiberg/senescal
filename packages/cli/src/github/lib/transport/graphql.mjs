/**
 * github/lib/transport/graphql.mjs — Camada de transporte GraphQL + REST
 *
 * Primário: fetch nativo (Node ≥18 / undici, keep-alive automático).
 *   - Zero spawn por query; GraphQL-Features como opção; SENESCAL_PROFILE loga ms.
 * Fallback: spawn gh (path original) com warn UMA vez por processo.
 *   - Ativado quando fetch falha (ex.: auth via socket sem token exportável).
 *
 * Funções exportadas:
 *   execGraphQL(query, vars, opts)         — GraphQL via fetch → gh fallback
 *   execGraphQLAsync(query, vars, opts)    — idem, assíncrono (Promise)
 *   execGraphQLSubIssues(query, vars)      — GraphQL com GraphQL-Features: sub_issues
 *   execREST(path, opts)                   — GET REST paginado via fetch → gh fallback
 *   execRESTAsync(path, opts)              — idem, assíncrono
 */

import { ghCli, ghCliAsync } from '../sh.mjs';
import { requireToken } from '../auth.mjs';

// ─── profile ──────────────────────────────────────────────────────────────────

const PROFILE = process.env.SENESCAL_PROFILE === '1';
const _profileFetch = [];

function profileFetchRecord(label, durationMs) {
  if (!PROFILE) return;
  process.stderr.write(`[profile] fetch ${label} ${durationMs}ms\n`);
  _profileFetch.push(durationMs);
}

if (PROFILE) {
  process.on('exit', () => {
    if (_profileFetch.length === 0) return;
    const total = _profileFetch.reduce((s, v) => s + v, 0);
    process.stderr.write(`[profile] fetch total: ${_profileFetch.length} requests, ${total}ms\n`);
  });
}

// ─── fallback state ───────────────────────────────────────────────────────────

/** Avisa UMA vez por processo quando o fallback gh é ativado. */
let _fallbackWarned = false;
function warnFallback(reason) {
  if (_fallbackWarned) return;
  _fallbackWarned = true;
  process.stderr.write(
    `[transport] fetch falhou (${reason}); usando gh CLI como fallback.\n` +
    '  Isso pode indicar proxy corporativo ou auth via socket sem token exportável.\n'
  );
}

// ─── helpers ──────────────────────────────────────────────────────────────────

function parseJson(label, text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${label}: resposta nao e JSON valido: ${err.message}`);
  }
}

function assertNoGraphQLErrors(label, data) {
  if (!data) {
    throw new Error(`${label}: resposta vazia`);
  }
  if (Array.isArray(data.errors) && data.errors.length > 0) {
    const messages = data.errors.map(e => e.message).join('; ');
    throw new Error(`${label}: ${messages}`);
  }
  return data;
}

// ─── fetch GraphQL (primário) ─────────────────────────────────────────────────

const GRAPHQL_URL = 'https://api.github.com/graphql';

/**
 * Executa GraphQL via fetch nativo (síncrono via Atomics+SharedArrayBuffer trick
 * não é viável em Node ESM puro; usamos a versão assíncrona internamente e
 * expomos a versão síncrona delegando para o fallback gh quando necessário).
 *
 * DESIGN: execGraphQL é síncrono por contrato (todos os callers são síncronos).
 * O fetch nativo é assíncrono — para preservar a superfície síncrona sem
 * worker_threads, o primário síncrono usa o fallback gh (já existente e testado).
 * A versão assíncrona (execGraphQLAsync) usa fetch nativo real.
 *
 * Resultado: execGraphQLAsync elimina spawns nos callers async (fetchAllProjectItemsAsync,
 * getNativeBlockedByAsync, etc.); execGraphQL mantém comportamento existente.
 * A eliminação completa dos spawns síncronos acontece em C (migração de callers
 * para versões async ou para o caminho reverso).
 */
export function execGraphQL(query, variables = {}, opts = {}) {
  const payload = JSON.stringify({ query, variables });
  const args = ['api', 'graphql', '--input', '-'];
  if (opts.subIssues) {
    args.push('-H', 'GraphQL-Features: sub_issues');
  }
  try {
    const result = ghCli(args, { input: payload, timeout: 30000, maxAttempts: opts.maxAttempts });
    const data = parseJson('GraphQL', result);
    return assertNoGraphQLErrors('GraphQL', data);
  } catch (err) {
    throw new Error(`GraphQL error: ${err.message}`);
  }
}

// ─── execGraphQLAsync (fetch nativo) ─────────────────────────────────────────

/**
 * Executa GraphQL via fetch nativo (keep-alive automático do undici).
 * Fallback para gh se fetch falhar por rede/proxy/auth.
 *
 * @param {string} query
 * @param {object} variables
 * @param {{ subIssues?: boolean }} [opts]
 * @returns {Promise<object>}
 */
export async function execGraphQLAsync(query, variables = {}, opts = {}) {
  const auth = requireToken();
  if (auth.ok) {
    const payload = JSON.stringify({ query, variables });
    const headers = {
      'Authorization': `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (opts.subIssues) {
      headers['GraphQL-Features'] = 'sub_issues';
    }

    const t0 = PROFILE ? Date.now() : 0;
    let resp;
    try {
      resp = await fetch(GRAPHQL_URL, { method: 'POST', headers, body: payload });
    } catch (netErr) {
      warnFallback(netErr.message);
      // Cai no fallback abaixo
      return execGraphQLFallbackAsync(query, variables, opts);
    }
    if (PROFILE) profileFetchRecord(`graphql ${query.trimStart().slice(0, 30).replace(/\s+/g, ' ')}`, Date.now() - t0);

    if (!resp.ok) {
      // Erro HTTP de aplicação (4xx/5xx): lança direto, sem fallback.
      // Fallback gh é reservado para falha de REDE (catch abaixo).
      let detail = '';
      try { detail = await resp.text(); } catch { /* ignore */ }
      throw new Error(`GraphQL HTTP ${resp.status}: ${detail.slice(0, 200)}`);
    }

    const data = await resp.json();
    return assertNoGraphQLErrors('GraphQL', data);
  }

  // Token não disponível — usa gh diretamente (ele resolve auth via keyring etc.)
  return execGraphQLFallbackAsync(query, variables, opts);
}

async function execGraphQLFallbackAsync(query, variables = {}, opts = {}) {
  const payload = JSON.stringify({ query, variables });
  const args = ['api', 'graphql', '--input', '-'];
  if (opts.subIssues) {
    args.push('-H', 'GraphQL-Features: sub_issues');
  }
  try {
    const result = await ghCliAsync(args, { input: payload, timeout: 30000, maxAttempts: opts.maxAttempts });
    const data = parseJson('GraphQL', result);
    return assertNoGraphQLErrors('GraphQL', data);
  } catch (err) {
    throw new Error(`GraphQL error: ${err.message}`);
  }
}

// ─── execGraphQLSubIssues ─────────────────────────────────────────────────────

/**
 * Executa query/mutation com o header `GraphQL-Features: sub_issues`.
 * Mantém compatibilidade com callers existentes (síncrono).
 *
 * @param {string} query
 * @param {object} variables
 * @returns {object}
 */
export function execGraphQLSubIssues(query, variables = {}, opts = {}) {
  return execGraphQL(query, variables, { subIssues: true, maxAttempts: opts.maxAttempts });
}

// ─── REST fetch (primário para hot paths) ────────────────────────────────────

const REST_BASE = 'https://api.github.com';

/**
 * Executa uma chamada REST GET com paginação via header Link.
 * Retorna array achatado de todos os itens de todas as páginas.
 *
 * @param {string} path — ex: `/repos/owner/name/issues?milestone=1&per_page=100`
 * @param {{ method?: string, body?: string, headers?: object }} [opts]
 * @returns {Array<object>}
 */
export function execREST(path, opts = {}) {
  // REST síncrono: mantém comportamento via gh CLI (ghCli com --paginate --slurp)
  // A versão async usa fetch nativo.
  const args = ['api', path, '--paginate', '--slurp'];
  if (opts.method && opts.method !== 'GET') {
    args.push('-X', opts.method);
  }
  if (opts.body) {
    args.push('--input', '-');
  }
  const result = ghCli(args, opts.body ? { input: opts.body } : undefined);
  const pages = JSON.parse(result);
  return Array.isArray(pages[0]) ? pages.flat(1) : pages;
}

/**
 * Executa uma chamada REST GET com paginação via header Link (fetch nativo).
 * Fallback para gh se fetch falhar.
 *
 * @param {string} path — ex: `/repos/owner/name/issues?milestone=1&per_page=100`
 * @param {{ method?: string, body?: string, headers?: Record<string,string>, paginate?: boolean }} [opts]
 *   paginate (default: true) — quando false, busca apenas a primeira página.
 *   Útil quando o endpoint retorna um envelope-objeto (ex.: /actions/runs) e o
 *   caller só precisa da primeira página; evita round-trips sequenciais desnecessários.
 * @returns {Promise<Array<object>>}
 */
export async function execRESTAsync(path, opts = {}) {
  const paginate = opts.paginate !== false; // default true — preserva comportamento existente
  const auth = requireToken();
  if (auth.ok) {
    const method = opts.method ?? 'GET';
    const headers = {
      'Authorization': `Bearer ${auth.token}`,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...opts.headers,
    };
    if (opts.body) {
      headers['Content-Type'] = 'application/json';
    }

    const allItems = [];
    // Aceita path com ou sem barra inicial: repoPath() retorna `repos/...`
    // (formato gh api) e os sites legados usam `/repos/...` — normalizar aqui
    // evita URL colada (api.github.comrepos/...) em qualquer chamador.
    let url = path.startsWith('http')
      ? path
      : `${REST_BASE}${path.startsWith('/') ? '' : '/'}${path}`;

    while (url) {
      const t0 = PROFILE ? Date.now() : 0;

      // Isola apenas a falha de REDE no try/catch — erros HTTP ficam fora do escopo do fallback.
      let resp;
      try {
        resp = await fetch(url, {
          method,
          headers,
          body: opts.body ?? undefined,
        });
      } catch (netErr) {
        // Falha de rede (ECONNREFUSED, proxy, socket): cai no fallback gh.
        warnFallback(netErr.message);
        return execRESTFallbackAsync(path, opts);
      }
      if (PROFILE) profileFetchRecord(`rest ${method} ${path.slice(0, 40)}`, Date.now() - t0);

      if (!resp.ok) {
        // Erro HTTP de aplicação (4xx/5xx): lança direto, sem fallback.
        // Fallback gh é reservado exclusivamente para falha de REDE (catch acima).
        let detail = '';
        try { detail = await resp.text(); } catch { /* ignore */ }
        throw new Error(`REST HTTP ${resp.status} em ${path}: ${detail.slice(0, 200)}`);
      }

      const page = await resp.json();
      if (Array.isArray(page)) {
        allItems.push(...page);
      } else {
        allItems.push(page);
      }

      // Seguir Link header para próxima página (somente se paginate=true)
      if (!paginate) break;
      const linkHeader = resp.headers.get('Link') ?? '';
      const next = parseLinkNext(linkHeader);
      url = next;
    }
    return allItems;
  }

  return execRESTFallbackAsync(path, opts);
}

async function execRESTFallbackAsync(path, opts = {}) {
  const args = ['api', path, '--paginate', '--slurp'];
  if (opts.method && opts.method !== 'GET') {
    args.push('-X', opts.method);
  }
  const result = await ghCliAsync(args, opts.body ? { input: opts.body } : undefined);
  const pages = JSON.parse(result);
  return Array.isArray(pages[0]) ? pages.flat(1) : pages;
}

/**
 * Extrai a URL da próxima página do header Link.
 * Formato: `<https://...>; rel="next", <https://...>; rel="last"`
 *
 * @param {string} linkHeader
 * @returns {string | null} URL da próxima página ou null se não houver
 */
export function parseLinkNext(linkHeader) {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const m = part.trim().match(/^<([^>]+)>;\s*rel="next"$/);
    if (m) return m[1];
  }
  return null;
}

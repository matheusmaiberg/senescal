/**
 * github/lib/auth.mjs — Autenticação e resolução de Project ID
 *
 * Camada 2 — helpers de auth sem dependência de graphql.mjs.
 * Nunca jogam exceção; sinalizam falha via { ok: false, error }.
 */

import { ghCli, ghCliAsync } from './sh.mjs';

// ─── requireToken ─────────────────────────────────────────────────────────────

/**
 * Cache in-process do resultado de requireToken().
 * O processo vive apenas ms — TTL desnecessário.
 * @type {{ ok: true, token: string } | { ok: false, token: null, error: string } | null}
 */
let _tokenCache = null;

/**
 * Verifica se o token GitHub está disponível via gh CLI.
 * Memoizado por processo: a primeira chamada faz o spawn de `gh auth token`;
 * todas as seguintes retornam o valor em memória (~600ms poupados por chamada).
 *
 * @returns {{ ok: true, token: string } | { ok: false, token: null, error: string }}
 */
export function requireToken() {
  if (_tokenCache !== null) return _tokenCache;
  try {
    const token = ghCli(['auth', 'token'], { timeout: 5000 });
    if (!token) {
      _tokenCache = {
        ok: false,
        token: null,
        error:
          'Token GitHub vazio. Execute: gh auth login\n' +
          'Ou defina GITHUB_TOKEN no ambiente.',
      };
      return _tokenCache;
    }
    _tokenCache = { ok: true, token };
    return _tokenCache;
  } catch {
    _tokenCache = {
      ok: false,
      token: null,
      error:
        'Token GitHub não disponível. Execute: gh auth login\n' +
        'Ou defina GITHUB_TOKEN no ambiente.',
    };
    return _tokenCache;
  }
}

// ─── getProjectId ─────────────────────────────────────────────────────────────

let _projectIdCache = null;

/**
 * Resolve o node-id do GitHub Project pelo título via `gh project list`.
 * Cai no `fallback` se o lookup falhar (ex.: token sem scope read:project).
 * Cacheado por processo.
 *
 * @param {string} owner    — login/org dona do projeto (ex.: 'my-org')
 * @param {string} title    — título exato do projeto (ex.: 'My Project')
 * @param {string} fallback — node-id configurado para usar se lookup falhar
 * @returns {string} node-id do ProjectV2
 */
export function getProjectId(owner, title, fallback) {
  if (_projectIdCache) return _projectIdCache;
  try {
    const out = ghCli(['project', 'list', '--owner', owner, '--format', 'json'], {
      timeout: 15000,
    });
    const projects = JSON.parse(out)?.projects ?? [];
    const match = projects.find((p) => p.title === title);
    if (match?.id) {
      _projectIdCache = match.id;
      return _projectIdCache;
    }
    // Lookup não encontrou o projeto — avisa e usa fallback
    console.warn(
      `[auth] Projeto "${title}" não encontrado em ${owner}. ` +
        'Usando PROJECT_ID do config como fallback.\n' +
        'Dica: gh auth refresh -s read:project',
    );
  } catch {
    // token sem read:project ou projeto inacessível → usa o fallback do config
    console.warn(
      `[auth] Falha ao listar projetos de ${owner}. ` +
        'Usando PROJECT_ID do config como fallback.\n' +
        'Dica: gh auth refresh -s read:project',
    );
  }
  _projectIdCache = fallback;
  return _projectIdCache;
}

/**
 * Variante assíncrona de getProjectId.
 * Permite iniciar o lookup de project list em paralelo com outros spawns
 * dentro de Promise.allSettled (evita serialização por spawnSync bloqueante).
 * Compartilha o mesmo cache _projectIdCache que a versão síncrona.
 *
 * @param {string} owner
 * @param {string} title
 * @param {string} fallback
 * @returns {Promise<string>} node-id do ProjectV2
 */
export async function getProjectIdAsync(owner, title, fallback) {
  if (_projectIdCache) return _projectIdCache;
  try {
    const out = await ghCliAsync(['project', 'list', '--owner', owner, '--format', 'json'], {
      timeout: 15000,
    });
    const projects = JSON.parse(out)?.projects ?? [];
    const match = projects.find((p) => p.title === title);
    if (match?.id) {
      _projectIdCache = match.id;
      return _projectIdCache;
    }
    console.warn(
      `[auth] Projeto "${title}" não encontrado em ${owner}. ` +
        'Usando PROJECT_ID do config como fallback.\n' +
        'Dica: gh auth refresh -s read:project',
    );
  } catch {
    console.warn(
      `[auth] Falha ao listar projetos de ${owner}. ` +
        'Usando PROJECT_ID do config como fallback.\n' +
        'Dica: gh auth refresh -s read:project',
    );
  }
  _projectIdCache = fallback;
  return _projectIdCache;
}

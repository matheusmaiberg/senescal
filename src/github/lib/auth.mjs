/**
 * github/lib/auth.mjs — Autenticação e resolução de Project ID
 *
 * Camada 2 — helpers de auth sem dependência de graphql.mjs.
 * Nunca jogam exceção; sinalizam falha via { ok: false, error }.
 */

import { execSync } from 'node:child_process';

// ─── requireToken ─────────────────────────────────────────────────────────────

/**
 * Verifica se o token GitHub está disponível via gh CLI.
 *
 * @returns {{ ok: true, token: string } | { ok: false, token: null, error: string }}
 */
export function requireToken() {
  try {
    const token = execSync('gh auth token', {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 5000,
    }).trim();
    if (!token) {
      return {
        ok: false,
        token: null,
        error:
          'Token GitHub vazio. Execute: gh auth login\n' +
          'Ou defina GITHUB_TOKEN no ambiente.',
      };
    }
    return { ok: true, token };
  } catch {
    return {
      ok: false,
      token: null,
      error:
        'Token GitHub não disponível. Execute: gh auth login\n' +
        'Ou defina GITHUB_TOKEN no ambiente.',
    };
  }
}

// ─── getProjectId ─────────────────────────────────────────────────────────────

let _projectIdCache = null;

/**
 * Resolve o node-id do GitHub Project pelo título via `gh project list`.
 * Cai no `fallback` se o lookup falhar (ex.: token sem scope read:project).
 * Cacheado por processo.
 *
 * @param {string} owner    — login/org dona do projeto (ex.: 'groufy')
 * @param {string} title    — título exato do projeto (ex.: 'fimdatrilha.com.br')
 * @param {string} fallback — node-id configurado para usar se lookup falhar
 * @returns {string} node-id do ProjectV2
 */
export function getProjectId(owner, title, fallback) {
  if (_projectIdCache) return _projectIdCache;
  try {
    const out = execSync(`gh project list --owner ${owner} --format json`, {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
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

/**
 * github/lib/auth.mjs — Autenticação e resolução de Project ID
 *
 * Camada 2 — helpers de auth sem dependência de graphql.mjs.
 * Nunca jogam exceção; sinalizam falha via { ok: false, error }.
 */

import { ghCli, ghCliAsync } from './sh.mjs';
import { loadManageConfig } from '#lib/manage-config';

// ─── requireToken ─────────────────────────────────────────────────────────────

/**
 * Cache in-process do resultado de requireToken().
 * O processo vive apenas ms — TTL desnecessário.
 * @type {{ ok: true, token: string } | { ok: false, token: null, error: string } | null}
 */
let _tokenCache = null;

/**
 * Verifica se o token GitHub está disponível.
 * Ordem de resolução:
 *   1. `GH_TOKEN` / `GITHUB_TOKEN` do ambiente (mesma precedência do gh) — ZERO spawn.
 *   2. Fallback: spawn de `gh auth token`.
 * Honrar a env elimina o spawn (~143ms) pago por TODO processo do CLI — e como
 * cada invocação é um processo novo (cadeia de hooks, comandos de agente), a env
 * torna o token um recurso de sessão em vez de um cold-start por comando.
 * Memoizado por processo (`_tokenCache`): chamadas seguintes retornam da memória.
 *
 * @returns {{ ok: true, token: string } | { ok: false, token: null, error: string }}
 */
export function requireToken() {
  if (_tokenCache !== null) return _tokenCache;

  // 1. Token do ambiente vence sobre o spawn (comportamento padrão do próprio gh).
  //    Usa o primeiro NÃO-vazio na MESMA ordem do gh — GH_TOKEN precede GITHUB_TOKEN
  //    (`gh help environment`; e o projeto injeta identidade via GH_TOKEN em
  //    resolveCommentIdentity). Whitespace num slot não mascara o outro válido.
  const envToken = [process.env.GH_TOKEN, process.env.GITHUB_TOKEN]
    .map(t => (t ?? '').trim())
    .find(Boolean);
  if (envToken) {
    _tokenCache = { ok: true, token: envToken };
    return _tokenCache;
  }

  // 2. Fallback: pergunta ao gh CLI.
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
 * Resolve o node-id do GitHub Project.
 *
 * Ordem de preferência:
 *   1. Cache de processo (evita I/O repetido na mesma invocação)
 *   2. `githubProject.projectId` do manage.config.json — retorna direto (zero spawn/fetch)
 *   3. Lookup via `gh project list` — necessário apenas quando o config não tem o ID;
 *      nesse caso emite fix_hint orientando a gravar o valor com `prismanage setup check github`.
 *
 * @param {string} owner    — login/org dona do projeto (ex.: 'my-org')
 * @param {string} title    — título exato do projeto (ex.: 'My Project')
 * @param {string} fallback — node-id do env/config para usar quando não há lookup
 * @returns {string} node-id do ProjectV2
 */
export function getProjectId(owner, title, fallback) {
  if (_projectIdCache) return _projectIdCache;

  // Config-first: se já existe projectId no config, usa direto (zero spawn)
  const cfg = loadManageConfig();
  const configProjectId = cfg.githubProject?.projectId;
  if (configProjectId) {
    _projectIdCache = configProjectId;
    return _projectIdCache;
  }

  // Sem ID no config — tenta descobrir via gh project list e avisa para gravar
  try {
    const out = ghCli(['project', 'list', '--owner', owner, '--format', 'json'], {
      timeout: 15000,
    });
    const projects = JSON.parse(out)?.projects ?? [];
    const match = projects.find((p) => p.title === title);
    if (match?.id) {
      _projectIdCache = match.id;
      console.warn(
        `[auth] projectId "${_projectIdCache}" descoberto via gh project list. ` +
          'Grave em manage.config.json (githubProject.projectId) para eliminar este spawn:\n' +
          '  prismanage setup check github',
      );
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
 *
 * Mesma ordem de preferência da versão síncrona:
 *   1. Cache de processo
 *   2. Config-first (`githubProject.projectId`) — zero spawn/fetch
 *   3. Lookup via `gh project list` com aviso de fix_hint
 *
 * Compartilha o mesmo cache _projectIdCache que a versão síncrona.
 *
 * @param {string} owner
 * @param {string} title
 * @param {string} fallback
 * @returns {Promise<string>} node-id do ProjectV2
 */
export async function getProjectIdAsync(owner, title, fallback) {
  if (_projectIdCache) return _projectIdCache;

  // Config-first: se já existe projectId no config, usa direto (zero spawn)
  const cfg = loadManageConfig();
  const configProjectId = cfg.githubProject?.projectId;
  if (configProjectId) {
    _projectIdCache = configProjectId;
    return _projectIdCache;
  }

  // Sem ID no config — tenta descobrir via gh project list e avisa para gravar
  try {
    const out = await ghCliAsync(['project', 'list', '--owner', owner, '--format', 'json'], {
      timeout: 15000,
    });
    const projects = JSON.parse(out)?.projects ?? [];
    const match = projects.find((p) => p.title === title);
    if (match?.id) {
      _projectIdCache = match.id;
      console.warn(
        `[auth] projectId "${_projectIdCache}" descoberto via gh project list. ` +
          'Grave em manage.config.json (githubProject.projectId) para eliminar este spawn:\n' +
          '  prismanage setup check github',
      );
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

/**
 * github/lib/milestones.mjs — Helper central para GitHub Milestones
 *
 * Funções REST puras (sem GraphQL). Lê/escreve estado local em
 * .milestone-active.json na raiz do repo (arquivo ignorado pelo git).
 *
 * Funções exportadas:
 *   getActiveMilestone()                            — lê estado local (zero rede)
 *   setActiveMilestone(number, title)               — persiste estado local
 *   clearActiveMilestone()                          — limpa estado
 *   createMilestone({ title, description, dueOn })  — POST REST
 *   listMilestones({ state })                       — GET REST
 *   setMilestone(contentNumber, milestoneNumber)    — PATCH REST (issue OU PR)
 *   setIssueMilestone(issueNumber, milestoneNumber) — alias legado de setMilestone
 *   resolveMilestone(titleQuery)                    — resolve número por substring
 *   getMilestoneDocPath(milestoneTitle, repoRoot)   — resolve path absoluto do doc em docs/milestones/
 */

import { existsSync, readFileSync, writeFileSync, unlinkSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { ghCli } from './sh.mjs';
import { execRESTAsync } from './transport/graphql.mjs';
import { memoizeSync } from '#lib/cache';
import { REPO_OWNER, REPO_NAME, requireRepo, repoPath } from './config.mjs';
import { loadManageConfig } from '#lib/manage-config';
import { resolvePaths } from '../../_engine/root.mjs';

/**
 * Guard fail-loud: owner e name DEVEM estar preenchidos antes de construir
 * qualquer URL REST. Evita requests silenciosos para /repos///milestones.
 * Lança com mensagem clara e instrução de correção.
 */
function assertRepoConfigured() {
  requireRepo('owner', REPO_OWNER);
  requireRepo('name',  REPO_NAME);
}

// ─── Estado local ─────────────────────────────────────────────────────────────

/**
 * Resolve o path do arquivo de milestone ativo.
 * Caminho canônico: <root>/.prismanage/milestone-active.json
 * Fallback legado:  <root>/.milestone-active.json  (se existir; sem warn — arquivo local)
 */
function activeFilePath() {
  const cfg = loadManageConfig();
  const root = cfg._root ?? process.cwd();
  const canonical = join(root, '.prismanage', 'milestone-active.json');
  const legacy    = join(root, '.milestone-active.json');
  // Se o arquivo legado existir e o canônico não, use o legado (compat transparente).
  if (!existsSync(canonical) && existsSync(legacy)) {
    return legacy;
  }
  return canonical;
}

/**
 * Lê o milestone ativo do arquivo local (zero rede).
 * @returns {{ number: number, title: string } | null}
 */
export const getActiveMilestone = memoizeSync(function getActiveMilestone() {
  const filePath = activeFilePath();
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}, { ttlMs: 5000 });

/**
 * Persiste o milestone ativo localmente.
 * @param {number} number
 * @param {string} title
 */
export function setActiveMilestone(number, title) {
  writeFileSync(activeFilePath(), JSON.stringify({ number, title }, null, 2), 'utf-8');
}

/**
 * Remove o milestone ativo local.
 */
export function clearActiveMilestone() {
  const filePath = activeFilePath();
  if (existsSync(filePath)) unlinkSync(filePath);
}

/**
 * Resolve o caminho do doc do milestone ativo, combinando estado local,
 * listagem de milestones e resolução de arquivo em docs/milestones/.
 *
 * @param {string} repoRoot — caminho absoluto da raiz do repo
 * @returns {{ number: number, title: string, state: string, open_issues: number, closed_issues: number, docPath: string|null }|null}
 */
const getActiveMilestoneDocPathImpl = memoizeSync(function getActiveMilestoneDocPath(repoRoot) {
  const active = getActiveMilestone();
  if (!active) return null;

  try {
    assertRepoConfigured();
    const raw = ghCli([
      'api',
      `repos/${REPO_OWNER}/${REPO_NAME}/milestones/${active.number}`,
      '-X', 'GET',
    ]);
    const m = JSON.parse(raw);
    const absDocPath = resolveMilestoneDocPath(m, repoRoot);
    const docPath = absDocPath ? relative(repoRoot, absDocPath).replace(/\\/g, '/') : null;
    return {
      number: m.number,
      title: m.title,
      state: m.state,
      open_issues: m.open_issues ?? 0,
      closed_issues: m.closed_issues ?? 0,
      docPath,
    };
  } catch {
    return null;
  }
}, { ttlMs: 5000 });

export { getActiveMilestoneDocPathImpl as getActiveMilestoneDocPath };

// ─── REST — leitura ───────────────────────────────────────────────────────────

/**
 * Lista milestones do repositório via REST.
 * @param {{ state?: 'open'|'closed'|'all' }} [opts]
 * @returns {Array<{ number: number, title: string, state: string, open_issues: number, closed_issues: number, due_on: string|null }>}
 */
export const listMilestones = memoizeSync(function listMilestones({ state = 'open' } = {}) {
  assertRepoConfigured();
  const raw = ghCli([
    'api',
    `repos/${REPO_OWNER}/${REPO_NAME}/milestones`,
    '-X', 'GET',
    '-f', `state=${state}`,
    '-f', 'per_page=100',
  ]);
  return JSON.parse(raw);
}, { ttlMs: 60000 });

/**
 * Lista milestones do repositório via REST (assíncrono).
 * Usa fetch nativo via execRESTAsync — zero spawn de gh.
 * @param {{ state?: 'open'|'closed'|'all' }} [opts]
 * @returns {Promise<Array<{ number: number, title: string, state: string, open_issues: number, closed_issues: number, due_on: string|null }>>}
 */
export async function listMilestonesAsync({ state = 'open' } = {}) {
  return execRESTAsync(`${repoPath('milestones')}?state=${state}&per_page=100`);
}

/**
 * Resolve o número de um milestone por substring do título.
 * @param {string} titleQuery
 * @returns {{ number: number, title: string, state: string, open_issues: number, closed_issues: number }}
 */
export function resolveMilestone(titleQuery) {
  const milestones = listMilestones({ state: 'all' });
  const q = titleQuery.toLowerCase();
  const found = milestones.filter(m => m.title.toLowerCase().includes(q));
  if (found.length === 0) {
    throw new Error(`Nenhum milestone encontrado para "${titleQuery}"`);
  }
  if (found.length > 1) {
    const titles = found.map(m => `#${m.number} ${m.title}`).join(', ');
    throw new Error(`Múltiplos milestones para "${titleQuery}": ${titles}`);
  }
  return found[0];
}

// ─── REST — escrita ───────────────────────────────────────────────────────────

/**
 * Cria um milestone no repositório.
 * @param {{ title: string, description?: string, dueOn?: string }} opts
 * @returns {{ number: number, title: string, state: string }}
 */
export function createMilestone({ title, description = '', dueOn } = {}) {
  assertRepoConfigured();
  const args = [
    'api',
    `repos/${REPO_OWNER}/${REPO_NAME}/milestones`,
    '-X', 'POST',
    '-f', `title=${title}`,
  ];
  if (description) args.push('-f', `description=${description}`);
  if (dueOn)       args.push('-f', `due_on=${dueOn}T23:59:59Z`);

  const raw = ghCli(args);
  return JSON.parse(raw);
}

/**
 * Atribui um milestone a um conteúdo (issue OU PR) via PATCH REST.
 *
 * GitHub trata PR como issue para fins de milestone — ambos respondem a
 * PATCH /repos/:o/:r/issues/<n>. Esse é o caminho canônico e NÃO passa por
 * `gh pr edit --milestone`, que aciona o GraphQL de Projects (classic),
 * deprecado e quebrando em alguns repos. (CASO 3.)
 *
 * @param {number} contentNumber — número da issue OU do PR
 * @param {number} milestoneNumber
 */
export function setMilestone(contentNumber, milestoneNumber) {
  assertRepoConfigured();
  ghCli([
    'api',
    `repos/${REPO_OWNER}/${REPO_NAME}/issues/${contentNumber}`,
    '-X', 'PATCH',
    '-f', `milestone=${milestoneNumber}`,
  ]);
}

/**
 * Alias legado: atribui milestone a uma issue. Mantido por compatibilidade
 * com callers existentes; delega ao canônico {@link setMilestone}.
 * @param {number} issueNumber
 * @param {number} milestoneNumber
 */
export function setIssueMilestone(issueNumber, milestoneNumber) {
  setMilestone(issueNumber, milestoneNumber);
}

// ─── Docs ─────────────────────────────────────────────────────────────────────

/**
 * Extrai frontmatter YAML básico de um arquivo .md.
 * Suporta campos escalares simples (string, number, null).
 *
 * @param {string} content
 * @returns {Record<string, string|number|null>}
 */
function parseFrontmatter(content) {
  const fm = {};
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return fm;
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim().replace(/\s+#.*$/, '').trim();
    v = v.replace(/^["']|["']$/g, '');
    if (v === '' || v.toLowerCase() === 'null') {
      fm[kv[1]] = null;
    } else if (/^-?\d+$/.test(v)) {
      fm[kv[1]] = Number(v);
    } else {
      fm[kv[1]] = v;
    }
  }
  return fm;
}

/**
 * Converte título de milestone em slug de nome de arquivo.
 * Ex.: "Wave 4: Consolidation" → "wave-4-consolidation".
 */
export function milestoneSlug(title) {
  return String(title)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Resolve o path absoluto do arquivo de doc correspondente ao milestone.
 *
 * Estratégia (ordem de prioridade):
 *   1. frontmatter `milestone:` exato
 *   2. frontmatter `github_milestone:` igual ao número do milestone
 *   3. frontmatter `title:` exato
 *   4. slug do título combina com nome do arquivo (sem extensão)
 *
 * @param {{ number: number, title: string } | string} milestone — objeto milestone ou título
 * @param {string} repoRoot — caminho absoluto da raiz do repo
 * @returns {string | null} — path absoluto do arquivo ou null se não encontrar
 */
export function resolveMilestoneDocPath(milestone, repoRoot) {
  const milestoneNumber = typeof milestone === 'object' ? milestone.number : null;
  const milestoneTitle = typeof milestone === 'object' ? milestone.title : milestone;
  // docs vem de paths.docs (config-driven) em vez do literal 'docs'.
  const docsDir = join(resolvePaths(repoRoot, loadManageConfig()).docs, 'milestones');
  if (!existsSync(docsDir)) return null;

  let files;
  try {
    files = readdirSync(docsDir).filter(f => f.endsWith('.md'));
  } catch {
    return null;
  }

  const candidates = [];
  for (const file of files) {
    const filePath = join(docsDir, file);
    let content;
    try {
      content = readFileSync(filePath, 'utf-8');
    } catch {
      continue;
    }
    const fm = parseFrontmatter(content);
    const baseName = file.slice(0, -3);

    // 1. campo milestone exato
    if (fm.milestone && String(fm.milestone) === String(milestoneTitle)) {
      return filePath;
    }

    // 2. campo github_milestone igual ao número
    if (milestoneNumber != null && fm.github_milestone === milestoneNumber) {
      return filePath;
    }

    // 3. campo title exato
    if (fm.title && String(fm.title) === String(milestoneTitle)) {
      return filePath;
    }

    // 4. fallback por slug (guarda para depois)
    if (baseName === milestoneSlug(milestoneTitle)) {
      candidates.push(filePath);
    }
  }

  return candidates[0] ?? null;
}

/**
 * @deprecated Use resolveMilestoneDocPath() para resolver docs de milestone.
 */
export function getMilestoneDocPath(milestoneTitle, repoRoot) {
  return resolveMilestoneDocPath(milestoneTitle, repoRoot);
}

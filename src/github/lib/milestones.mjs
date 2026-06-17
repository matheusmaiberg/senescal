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
 *   setIssueMilestone(issueNumber, milestoneNumber) — PATCH REST
 *   resolveMilestone(titleQuery)                    — resolve número por substring
 *   getMilestoneDocPath(milestoneTitle, repoRoot)   — resolve path em docs/milestones/ pelo frontmatter
 */

import { existsSync, readFileSync, writeFileSync, unlinkSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { ghCli } from './sh.mjs';
import { REPO_OWNER, REPO_NAME } from './config.mjs';
import { loadManageConfig } from '#lib/manage-config';

// ─── Estado local ─────────────────────────────────────────────────────────────

function activeFilePath() {
  const cfg = loadManageConfig();
  const root = cfg._root ?? process.cwd();
  return join(root, '.milestone-active.json');
}

/**
 * Lê o milestone ativo do arquivo local (zero rede).
 * @returns {{ number: number, title: string } | null}
 */
export function getActiveMilestone() {
  const filePath = activeFilePath();
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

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

// ─── REST — leitura ───────────────────────────────────────────────────────────

/**
 * Lista milestones do repositório via REST.
 * @param {{ state?: 'open'|'closed'|'all' }} [opts]
 * @returns {Array<{ number: number, title: string, state: string, open_issues: number, closed_issues: number, due_on: string|null }>}
 */
export function listMilestones({ state = 'open' } = {}) {
  const raw = ghCli([
    'api',
    `repos/${REPO_OWNER}/${REPO_NAME}/milestones`,
    '-X', 'GET',
    '-f', `state=${state}`,
    '-f', 'per_page=100',
  ]);
  return JSON.parse(raw);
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
 * Atribui um milestone a uma issue via PATCH REST.
 * @param {number} issueNumber
 * @param {number} milestoneNumber
 */
export function setIssueMilestone(issueNumber, milestoneNumber) {
  ghCli([
    'api',
    `repos/${REPO_OWNER}/${REPO_NAME}/issues/${issueNumber}`,
    '-X', 'PATCH',
    '-f', `milestone=${milestoneNumber}`,
  ]);
}

// ─── Docs locais ─────────────────────────────────────────────────────────────

/**
 * Resolve o path relativo do arquivo de doc de um milestone em docs/milestones/.
 *
 * Lê todos os .md em docs/milestones/, faz parse do frontmatter YAML e
 * compara o campo `milestone:` com o título recebido.
 *
 * @param {string} milestoneTitle — título exato do milestone (campo `milestone:` no frontmatter)
 * @param {string} repoRoot       — path absoluto da raiz do repositório
 * @returns {string|null}         — path relativo (ex: "docs/milestones/foo.md") ou null se não encontrar
 */
export function getMilestoneDocPath(milestoneTitle, repoRoot) {
  const docsDir = join(repoRoot, 'docs', 'milestones');
  if (!existsSync(docsDir)) return null;

  const files = readdirSync(docsDir).filter(f => f.endsWith('.md'));

  for (const file of files) {
    const content = readFileSync(join(docsDir, file), 'utf-8');
    const match = content.match(/^---[\s\S]*?^milestone:\s*["']?(.+?)["']?\s*$/m);
    if (match && match[1] === milestoneTitle) {
      return `docs/milestones/${file}`;
    }
  }

  return null;
}

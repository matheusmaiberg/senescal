/**
 * release/lib/repo.mjs — Metadados do repositório git para o domínio release
 *
 * Funções puras de I/O git: nunca importam github/lib/config.mjs nem
 * github/lib/github.mjs, pois o domínio release pode ser usado em repos
 * sem manage.config.json.
 */

import path from 'node:path';
import { sh } from '../../github/lib/sh.mjs';
import { parseCommits } from './conventional.mjs';

// ─── resolveRepo ──────────────────────────────────────────────────────────────

/**
 * Resolve owner e nome do repositório a partir da URL do remote `origin`.
 * Aceita:
 *   https://github.com/owner/repo(.git)
 *   git@github.com:owner/repo(.git)
 *
 * @param {string} root — raiz do repo (cwd para git)
 * @returns {{ owner: string, name: string }}
 * @throws {Error} se o remote não for GitHub ou não existir
 */
export function resolveRepo(root) {
  let url;
  try {
    url = sh('git', ['remote', 'get-url', 'origin'], { cwd: root });
  } catch (err) {
    throw new Error(
      `Não foi possível obter URL do remote 'origin': ${err.message}\n` +
      'Certifique-se de que o repositório tem um remote chamado "origin".'
    );
  }

  // HTTPS: https://github.com/owner/repo(.git)
  const https = /^https?:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url);
  if (https) return { owner: https[1], name: https[2] };

  // SSH: git@github.com:owner/repo(.git)
  const ssh = /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url);
  if (ssh) return { owner: ssh[1], name: ssh[2] };

  throw new Error(
    `Remote 'origin' não é um repositório GitHub: "${url}"\n` +
    'Formatos aceitos: https://github.com/owner/repo  ou  git@github.com:owner/repo'
  );
}

// ─── gitFacts ─────────────────────────────────────────────────────────────────

/**
 * Coleta metadados do estado atual do repo.
 *
 * @param {string} root      — raiz do repo
 * @param {string} tagPrefix — prefixo de tag (ex.: 'v' ou 'cli-v')
 * @returns {{
 *   branch: string,
 *   defaultBranch: string,
 *   clean: boolean,
 *   ahead: number,
 *   behind: number,
 *   remoteMissing: boolean,
 *   lastTag: string|null,
 *   commits: Array,
 * }}
 */
export function gitFacts(root, tagPrefix) {
  // Branch atual
  const branch = sh('git', ['branch', '--show-current'], { cwd: root });

  // Branch padrão via symbolic-ref; fallback 'master'
  let defaultBranch = 'master';
  try {
    const symref = sh('git', ['symbolic-ref', 'refs/remotes/origin/HEAD', '--short'], { cwd: root });
    // Resultado: 'origin/master' → 'master'
    defaultBranch = symref.split('/').slice(1).join('/') || 'master';
  } catch {
    // remote HEAD não configurado — usa fallback
  }

  // Árvore limpa
  const statusOut = sh('git', ['status', '--porcelain'], { cwd: root });
  const clean = statusOut === '';

  // Ahead / behind do remote
  let ahead = 0;
  let behind = 0;
  let remoteMissing = false;
  try {
    const countOut = sh(
      'git',
      ['rev-list', '--left-right', '--count', `origin/${branch}...HEAD`],
      { cwd: root }
    );
    // Formato: "<behind>\t<ahead>"
    const parts = countOut.split(/\s+/);
    behind = parseInt(parts[0], 10) || 0;
    ahead = parseInt(parts[1], 10) || 0;
  } catch {
    // Remote da branch não existe (branch nova não publicada)
    remoteMissing = true;
  }

  // Última tag que corresponde ao prefixo
  let lastTag = null;
  try {
    lastTag = sh(
      'git',
      ['describe', '--tags', '--abbrev=0', '--match', `${tagPrefix}*`],
      { cwd: root }
    );
  } catch {
    // Nenhuma tag encontrada — ok, será null
  }

  // Commits desde a última tag (com body para detectar BREAKING CHANGE)
  // Usa separador NUL (%x00) entre commits para split seguro
  const logArgs = lastTag
    ? ['log', `${lastTag}..HEAD`, '--format=%h %s%n%b%x00']
    : ['log', '--format=%h %s%n%b%x00'];

  const logOut = sh('git', logArgs, { cwd: root });

  // Divide commits pelo separador NUL; cada bloco = "<hash subject>\n<body>"
  const rawCommits = logOut
    .split('\x00')
    .map((block) => block.trim())
    .filter(Boolean);

  const commits = [];
  for (const block of rawCommits) {
    const lines = block.split(/\r?\n/);
    const subjectLine = lines[0] ?? '';
    const body = lines.slice(1).join('\n');

    const parsed = parseCommits(subjectLine);
    if (!parsed.length) continue;

    const commit = parsed[0];
    // BREAKING CHANGE no body também marca como breaking
    if (!commit.breaking && /BREAKING CHANGE/i.test(body)) {
      commit.breaking = true;
    }
    commits.push(commit);
  }

  return { branch, defaultBranch, clean, ahead, behind, remoteMissing, lastTag, commits };
}

/**
 * github/check/pr-issues.mjs — Pré-PR: cross-check issues vs branch
 *
 * Comando: prismanage github check pr-issues
 *
 * Antes de criar um PR, mostra quais issues abertas esta branch resolve
 * ou pode estar em conflito. Informativo — não bloqueia por si só.
 *
 * Algoritmo:
 *   1. Valida autenticação via requireToken()
 *   2. Lê branch atual; recusa em branches protegidas
 *   3. Lista issues abertas via `gh issue list`
 *   4. Extrai números referenciados:
 *      a. do nome da branch: regex [/-](\d{2,})
 *      b. de commits recentes: git log origin/master..HEAD → #(\d+)
 *   5. Cross-referencia: resolves / conflicts (heurística) / unrelated
 *
 * Read-only — não modifica nada.
 */

import { spawnSync } from 'node:child_process';
import { git } from '#lib/git';
import { requireToken } from '../lib/graphql.mjs';
import { getCurrentBranch } from '../lib/sh.mjs';

const PROTECTED_BRANCHES = new Set(['master', 'main', 'deploy']);
const MAX_CONFLICTS = 3;

/**
 * Executa `gh issue list` retornando array de { number, title, labels }.
 * Lança erro se o comando falhar.
 */
function fetchOpenIssues() {
  const res = spawnSync(
    'gh',
    ['issue', 'list', '--state', 'open', '--json', 'number,title,labels', '--limit', '100'],
    { encoding: 'utf-8', timeout: 30000 },
  );

  if (res.status !== 0) {
    const stderr = (res.stderr ?? '').trim();
    throw new Error(stderr || 'gh issue list falhou');
  }

  const stdout = (res.stdout ?? '').trim();
  if (!stdout) return [];

  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`Resposta inesperada do gh issue list: ${stdout.slice(0, 120)}`);
  }
}

/**
 * Extrai números de issue referenciados no nome da branch.
 * Regex: [/-](\d{2,}) — qualquer número de 2+ dígitos precedido de / ou -
 * @param {string} branch
 * @returns {Set<number>}
 */
function numbersFromBranch(branch) {
  const nums = new Set();
  const re = /[/\-](\d{2,})/g;
  let m;
  while ((m = re.exec(branch)) !== null) {
    nums.add(Number(m[1]));
  }
  return nums;
}

/**
 * Extrai números de issue referenciados em mensagens de commit.
 * git log origin/master..HEAD --format=%B → busca #(\d+)
 * @param {string} repoRoot
 * @returns {Set<number>}
 */
function numbersFromCommits(repoRoot) {
  const res = git(
    ['log', 'origin/master..HEAD', '--format=%B'],
    { cwd: repoRoot, allowFail: true },
  );

  if (!res.ok || !res.stdout) return new Set();

  const nums = new Set();
  const re = /#(\d+)/g;
  let m;
  while ((m = re.exec(res.stdout)) !== null) {
    nums.add(Number(m[1]));
  }
  return nums;
}

/**
 * Extrai "palavras significativas" do slug da branch (comprimento >= 5).
 * Remove prefixo de tipo (feat/, fix/, chore/, etc.) e números.
 * @param {string} branch
 * @returns {string[]}
 */
function slugWords(branch) {
  return branch
    .replace(/^[a-z]+\//, '')         // remove prefixo tipo: feat/, fix/
    .split(/[/\-_]+/)
    .filter(w => w.length >= 5 && !/^\d+$/.test(w))
    .map(w => w.toLowerCase());
}

/**
 * Verifica se o título de uma issue compartilha palavras significativas com o slug da branch.
 * @param {string} issueTitle
 * @param {string[]} words
 * @returns {boolean}
 */
function hasWordOverlap(issueTitle, words) {
  if (!words.length) return false;
  const titleLower = issueTitle.toLowerCase();
  return words.some(w => titleLower.includes(w));
}

export default {
  name: 'github-check-pr-issues',
  description: 'Pré-PR: mostra issues abertas que esta branch resolve ou conflita',
  severity: 'warn',
  when: ['manual', 'pre-push'],

  async run(ctx) {
    const { log, paths } = ctx;

    // ── 1. Autenticação ───────────────────────────────────────────────────────

    try {
      requireToken();
    } catch (err) {
      return { ok: false, message: err.message, fix_hint: 'gh auth status' };
    }

    // ── 2. Branch atual ───────────────────────────────────────────────────────

    const branch = getCurrentBranch(paths.root);

    if (PROTECTED_BRANCHES.has(branch)) {
      return {
        ok: false,
        message: 'Em branch protegida — não há PR a criar',
        open_questions: [],
      };
    }

    log.info(`Verificando issues para branch: ${branch}`);

    // ── 3. Issues abertas ─────────────────────────────────────────────────────

    let openIssues;
    try {
      openIssues = fetchOpenIssues();
    } catch (err) {
      return {
        ok: false,
        message: `Não foi possível listar issues: ${err.message}`,
        fix_hint: 'gh auth status',
        open_questions: [],
      };
    }

    if (openIssues.length === 0) {
      return {
        ok: true,
        message: 'Nenhuma issue aberta no repositório',
        details: [],
        open_questions: [],
      };
    }

    // ── 4. Números referenciados ──────────────────────────────────────────────

    const fromBranch  = numbersFromBranch(branch);
    const fromCommits = numbersFromCommits(paths.root);
    const referenced  = new Set([...fromBranch, ...fromCommits]);

    // ── 5. Cross-reference ────────────────────────────────────────────────────

    const openByNumber = new Map(openIssues.map(i => [i.number, i]));

    // resolves: issues abertas cujo número está em referenced
    const resolves = [];
    for (const n of referenced) {
      if (openByNumber.has(n)) {
        resolves.push(openByNumber.get(n));
      }
    }

    // conflicts: issues abertas não em referenced, mas com sobreposição de palavras
    const resolveNumbers = new Set(resolves.map(i => i.number));
    const words = slugWords(branch);
    const conflicts = [];

    for (const issue of openIssues) {
      if (resolveNumbers.has(issue.number)) continue;
      if (referenced.has(issue.number)) continue;
      if (hasWordOverlap(issue.title, words)) {
        conflicts.push(issue);
        if (conflicts.length >= MAX_CONFLICTS) break;
      }
    }

    // unrelated: todos os demais
    const conflictNumbers = new Set(conflicts.map(i => i.number));
    const unrelatedCount = openIssues.filter(
      i => !resolveNumbers.has(i.number) && !conflictNumbers.has(i.number),
    ).length;

    // ── 6. Resultado ──────────────────────────────────────────────────────────

    const details = [];

    for (const issue of resolves) {
      details.push(`✓ Resolve #${issue.number}: ${issue.title}`);
    }
    for (const issue of conflicts) {
      details.push(`⚠ Possível conflito #${issue.number}: ${issue.title} (heurística de palavras)`);
    }
    if (unrelatedCount > 0) {
      details.push(`ℹ ${unrelatedCount} issues abertas não relacionadas`);
    }

    // Mensagem de resumo
    const resolvePart   = resolves.length
      ? `Resolve ${resolves.map(i => `#${i.number}`).join(', ')}`
      : 'Nenhuma issue resolvida explicitamente';
    const conflictPart  = `${conflicts.length} conflito${conflicts.length !== 1 ? 's' : ''}`;
    const unrelatedPart = `${unrelatedCount} issues não relacionadas`;

    const message = `${resolvePart} · ${conflictPart} · ${unrelatedPart}`;

    // fix_hint: quando referenced não vazio mas resolves está vazio
    // (números encontrados na branch/commits mas não estão em issues abertas,
    // ou nenhuma referência encontrada — orienta o dev a adicionar Closes #N no PR)
    const fix_hint = (resolves.length === 0 && referenced.size > 0)
      ? "Adicione 'Closes #N' no corpo do PR para cada issue que esta branch resolve."
      : undefined;

    return {
      ok: true,
      message,
      details,
      ...(fix_hint !== undefined ? { fix_hint } : {}),
      open_questions: [],
    };
  },
};

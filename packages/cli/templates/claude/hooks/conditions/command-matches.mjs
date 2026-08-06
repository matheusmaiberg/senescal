/**
 * conditions/command-matches.mjs — Predicados sobre comandos shell.
 *
 * Re-exporta os helpers de lib/command-verbs.mjs com nomes semânticos para as
 * regras. Camada de adaptação: rules não precisam conhecer os nomes internos
 * do tokenizador.
 *
 * Pure functions, zero side-effects. Fail-open por construção (tokenizador
 * mascarado já é fail-safe para input estranho).
 */

import path from 'node:path';

export {
  // Detecção de invocação específica: `prismanage <args...>`
  // @param {string} cmd
  // @param {string[]} requiredArgs — subcomandos consecutivos (ex.: ['github','sync','done'])
  // @param {{ excludeFlags?: string[] }} opts — flags que invalidam (--help, --dry-run)
  // @returns {boolean}
  isPrismanageInvocation,

  // O comando invoca o prismanage de qualquer forma reconhecida?
  // (prismanage, node .../prismanage.mjs, pnpm exec/dlx prismanage)
  // @param {string} cmd
  // @returns {boolean}
  invokesPrismanage,

  // O comando observa git/gh cru (para log determinístico)?
  // @param {string} cmd
  // @returns {boolean}
  observesRawGitGh,

  // Parse completo: devolve [{cmd, sub, words, gitDirTarget}]
  // @param {string} cmd
  // @returns {Array}
  parseCommand,

  // Token após o subcomando (ex.: `add` em `git worktree add`)
  // @param {object} seg
  // @returns {string|null}
  nextWordAfterSub,

  // Segmentos do comando (separados por ; | & \n ( ))
  // @param {string} cmd
  // @returns {string[]}
  commandSegments,
} from '../lib/command-verbs.mjs';

/**
 * O comando é um subcomando específico de git? (ex.: git push, git stash)
 * @param {string} cmd
 * @param {string} sub — subcomando esperado (push, stash, commit, etc.)
 * @returns {boolean}
 */
export function isGitSubcommand(cmd, sub) {
  for (const seg of parseCommand(cmd)) {
    if (seg.cmd === 'git' && seg.sub === sub) return true;
  }
  return false;
}

/**
 * O comando é um subcomando específico de gh? (ex.: gh pr create)
 * @param {string} cmd
 * @param {string} sub — subcomando (pr, issue, etc.)
 * @param {string} [action] — sub-subcomando (create, merge, etc.)
 * @returns {boolean}
 */
export function isGhSubcommand(cmd, sub, action) {
  for (const seg of parseCommand(cmd)) {
    if (seg.cmd !== 'gh' || seg.sub !== sub) continue;
    if (action === undefined) return true;
    // words[2] é o sub-subcomando (words[0]='gh', words[1]='pr', words[2]='create')
    if (seg.words[2] === action) return true;
  }
  return false;
}

/**
 * Extrai a resposta (tool_response) do input como string lowercase.
 * Útil para rules que checam sucesso/falha da ferramenta.
 * @param {object} input
 * @returns {string}
 */
export function responseLower(input) {
  return JSON.stringify(input.tool_response || '').toLowerCase();
}

/**
 * A resposta indica falha/erro? (heurística de palavras-chave)
 * @param {object} input
 * @returns {boolean}
 */
export function responseIsError(input) {
  const resp = responseLower(input);
  return /error|falhou|❌|abort|not\s+merged|nao\s+mergeou|denied/.test(resp);
}

/**
 * Extrai caracteres de flags curtas (ex.: -b, -pb → {'b','p'}).
 * Compartilhado entre dirty-tree e protected-branch.
 * @param {string[]} words — palavras do segmento
 * @returns {Set<string>}
 */
export function shortFlagChars(words) {
  const chars = new Set();
  for (const w of words) {
    const m = /^-([a-zA-Z]+)$/.exec(w);
    if (m) for (const c of m[1]) chars.add(c);
  }
  return chars;
}

/**
 * REGRA DO ALVO -C: git com `-C <path>` ou `--git-dir=<path>` apontando para
 * outra árvore → o comando não afeta esta worktree, ignorar.
 * @param {object} seg — segmento parseado (de parseCommand)
 * @param {string} cwdAbs — cwd atual (absoluto)
 * @returns {boolean} — true se o git aponta para outra árvore (deve ignorar)
 */
export function isGitTargetingOtherTree(seg, cwdAbs) {
  return seg.gitDirTarget !== null && path.resolve(cwdAbs, seg.gitDirTarget) !== cwdAbs;
}

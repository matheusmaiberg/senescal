/**
 * rules/protected-branch.mjs — Gate 2: bloqueia início de trabalho em branch protegida.
 *
 * BLOQUEIA iniciar trabalho (commit, checkout -b, switch -c) no dir principal
 * quando:
 *   - A branch atual é protegida (master/main)
 *   - OU a sessão está atrás da integração
 *   - OU a sessão NÃO está detached no topo da branch
 *
 * Os 3 sinais de que 2 sessões vão se atropelar no mesmo HEAD.
 * Redireciona para `prismanage agent sync start <issue>`.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ✅ Comandos `prismanage` NÃO são bloqueados por este hook — passam livremente.
 *
 * ❌ Este hook bloqueia APENAS git cru de "início de trabalho" no dir principal em master:
 *    - git commit (qualquer commit em master no dir principal)
 *    - git checkout -b / -B (criar branch em master no dir principal)
 *    - git switch -c / -C / --create (criar branch em master no dir principal)
 *
 * ✅ Exemplos PERMITIDOS (passam por este hook sem bloqueio):
 *    - prismanage github sync push / sync pr / sync done
 *    - prismanage github check context / queue / etc.
 *    - prismanage agent sync start <issue>
 *    - prismanage list
 *    - git status / git log / git diff / git show (read-only)
 *    - git add <arquivo> (stage específico, não é "início de trabalho")
 *    - git checkout -b <branch> em worktree isolada (não é dir principal)
 *    - git commit em worktree isolada (não é dir principal)
 *
 * 💡 Se você recebeu deny deste hook:
 *    - Use worktree isolada: `prismanage agent sync start <issue>`
 *    - Ou detacha o dir principal: `prismanage agent sync detach`
 *    - Comandos prismanage passam livremente — use-os
 *
 * ⚠️ Este hook SÓ dispara no dir principal (isMainWorktree) em master/atrás/não-detached.
 *    Em worktree isolada, este hook não dispara.
 *
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import path from 'node:path';
import { parseCommand, shortFlagChars, isGitTargetingOtherTree } from '../conditions/command-matches.mjs';
import { checkSessionFast, isMainWorktree, isOnProtected, isBehind, isNotDetached, getBranch, getFixHint } from '../conditions/session-state.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'protected-branch',
  events: ['PreToolUse'],
  priority: 70,
};

/**
 * O comando é "starting" (início de trabalho: commit, checkout -b, switch -c)?
 * @param {string} cmd
 * @param {string} cwd
 * @returns {boolean}
 */
export function isStarting(cmd, cwd) {
  const cwdAbs = path.resolve(cwd);
  for (const seg of parseCommand(cmd)) {
    if (seg.cmd !== 'git' || !seg.sub) continue;
    // REGRA DO ALVO -C: git em outra árvore → ignora
    if (isGitTargetingOtherTree(seg, cwdAbs)) continue;

    const flags = shortFlagChars(seg.words);
    const createsBranch = flags.has('b') || flags.has('B');
    const createsSwitch = flags.has('c') || flags.has('C') || seg.words.includes('--create');

    if (seg.sub === 'commit') return true;
    if (seg.sub === 'checkout' && createsBranch) return true;
    if (seg.sub === 'switch' && createsSwitch) return true;
  }
  return false;
}

export function matches(input, { cwd }) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return isStarting(cmd, cwd || process.cwd());
}

export function execute(input, { cwd }) {
  const session = checkSessionFast();
  if (!session || !isMainWorktree(session)) return null;

  const protected_ = isOnProtected(session);
  const behind = isBehind(session);
  const notDetached = isNotDetached(session);

  if (!protected_ && !behind && !notDetached) return null;

  const branch = getBranch(session);
  const reason = notDetached
    ? `não está detached no topo de ${branch || 'master/main'}`
    : 'risco de colisão multi-sessão — 2 sessões dividem o mesmo HEAD e uma atropela a outra (foi o que embaralhou os commits do #47)';
  const fixHint = getFixHint(session) || '';

  return deny(
    `prismanage: iniciar trabalho (branch/commit) no working dir PRINCIPAL com ` +
    `${reason}. Comece isolado: ` +
    `prismanage agent sync start <issue> (worktree própria + registro no radar). ` +
    `Numa worktree isolada este gate não dispara. ${fixHint}`
  );
}

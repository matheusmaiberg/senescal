/**
 * rules/dirty-tree.mjs — Gate 1: bloqueia sync/reescrita em árvore suja.
 *
 * BLOQUEIA git de sync/reescrita (stash/pull/merge/rebase/checkout/switch)
 * quando o dir principal está SUJO — o caso que gerou o stash-pop conflitante
 * no calendar.tsx.
 *
 * NÃO dispara em worktrees isoladas (o agente é dono da árvore).
 *
 * Verbos risky (sync/reescrita):
 *   stash, pull, merge, rebase, checkout, switch (sem flag de criação)
 *   reset --hard
 *
 * Checkout/switch COM flag de criação (-b/-B/-c/-C/--create) entram no
 * protected-branch rule (starting), não aqui.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ✅ Comandos `prismanage` NÃO são bloqueados por este hook — passam livremente.
 *
 * ❌ Este hook bloqueia APENAS git cru de sync/reescrita em árvore suja no dir principal:
 *    - git stash / git stash pop
 *    - git pull
 *    - git merge
 *    - git rebase
 *    - git checkout (sem -b/-B)
 *    - git switch (sem -c/-C/--create)
 *    - git reset --hard
 *
 * ✅ Exemplos PERMITIDOS (passam por este hook sem bloqueio):
 *    - prismanage github sync push / sync pr / sync done
 *    - prismanage github check context / queue / etc.
 *    - prismanage list
 *    - git status / git log / git diff / git show (read-only)
 *    - git add <arquivo> (stage específico)
 *    - git commit (em worktree isolada)
 *    - git checkout -b <branch> (cai no protected-branch, não aqui)
 *
 * 💡 Se você recebeu deny deste hook:
 *    - Opção 1: commite o trabalho atual antes de fazer sync
 *    - Opção 2: use worktree isolada (`prismanage agent sync start <issue>`)
 *    - Opção 3: se for read-only (status/log/diff), o comando NÃO seria bloqueado —
 *      verifique se não há outro hook bloqueando
 *
 * ⚠️ Este hook SÓ dispara no dir principal (isMainWorktree) com árvore suja.
 *    Em worktree isolada, o agente é dono da árvore e este hook não dispara.
 *
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import path from 'node:path';
import { parseCommand, shortFlagChars, isGitTargetingOtherTree } from '../conditions/command-matches.mjs';
import { checkSessionFast, isMainWorktree, isDirty, getFixHint } from '../conditions/session-state.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'dirty-tree',
  events: ['PreToolUse'],
  priority: 80,
};

/** Verbos git que corrompem árvore suja (sync/reescrita). */
const RISKY_GIT_SUBS = new Set(['stash', 'pull', 'merge', 'rebase', 'checkout', 'switch']);

/**
 * Classifica o comando: é risky (sync/reescrita)?
 * @param {string} cmd
 * @param {string} cwd
 * @returns {boolean}
 */
export function isRisky(cmd, cwd) {
  const cwdAbs = path.resolve(cwd);
  for (const seg of parseCommand(cmd)) {
    if (seg.cmd !== 'git' || !seg.sub) continue;
    // REGRA DO ALVO -C: git em outra árvore → ignora
    if (isGitTargetingOtherTree(seg, cwdAbs)) continue;

    const flags = shortFlagChars(seg.words);
    const createsBranch = flags.has('b') || flags.has('B');
    const createsSwitch = flags.has('c') || flags.has('C') || seg.words.includes('--create');

    if (seg.sub === 'reset' && seg.words.includes('--hard')) return true;
    if (seg.sub === 'checkout' && !createsBranch) return true;
    if (seg.sub === 'switch' && !createsSwitch) return true;
    if (RISKY_GIT_SUBS.has(seg.sub) && !createsBranch && !createsSwitch) return true;
  }
  return false;
}

export function matches(input, { cwd }) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return isRisky(cmd, cwd || process.cwd());
}

export function execute(input, { cwd }) {
  const cmd = String(input.tool_input?.command || '');
  const session = checkSessionFast();

  // Só bloqueia no dir principal (worktree isolada = dono da árvore)
  if (!session || !isMainWorktree(session)) return null;
  if (!isDirty(session)) return null;

  const fixHint = getFixHint(session) || 'Use uma worktree isolada (prismanage agent sync start <nome>).';
  return deny(
    `prismanage: '${cmd}' no working dir PRINCIPAL com árvore suja pode gerar ` +
    `conflito/stash-pop (foi o que quebrou o calendar.tsx). ${fixHint}`
  );
}

/**
 * rules/prismanage-lock.mjs — Hook #2 "funnel".
 *
 * TRAVA comandos git/gh CRUS de publicação e redireciona para o prismanage.
 * Mantém o pipeline (issue → branch → PR → merge → board, com review assinado)
 * sem ser burlado — nem depois de uma compactação.
 *
 * Regras (tabela de redirecionamento):
 *   gh pr create     → prismanage github sync pr
 *   gh pr merge      → prismanage github sync done
 *   gh issue create  → prismanage github make issue
 *   git push         → prismanage github sync pr / sync push
 *   git worktree add → prismanage agent sync start
 *
 * Comandos que JÁ invocam o prismanage são sempre permitidos (ele é dono
 * desses verbos). Log determinístico de git/gh cru: toda observação é
 * appendada em .prismanage/git-gh-cru.log (mesmo se permitida).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ✅ Comandos `prismanage` NÃO são bloqueados por este hook — passam livremente.
 *    A linha `if (invokesPrismanage(cmd)) return null;` garante bypass total.
 *
 * ❌ Este hook bloqueia APENAS git/gh CRU de publicação:
 *    - git push
 *    - gh pr create
 *    - gh pr merge
 *    - gh issue create
 *    - git worktree add
 *
 * ✅ Exemplos PERMITIDOS (passam por este hook sem bloqueio):
 *    - prismanage github sync push
 *    - prismanage github sync pr "fix"
 *    - prismanage github sync done "fix"
 *    - prismanage github make issue --title "..."
 *    - prismanage agent sync start 42
 *    - prismanage github check context
 *    - prismanage list
 *    - git status / git log / git diff (read-only)
 *    - git add <arquivo> (stage específico)
 *    - git commit (em worktree isolada, não no dir principal em master)
 *
 * ❌ Exemplos BLOQUEADOS (use o equivalente prismanage):
 *    - git push origin master         → use: prismanage github sync push
 *    - gh pr create --title "..."     → use: prismanage github sync pr "..."
 *    - gh pr merge 42                 → use: prismanage github sync done "..."
 *    - git worktree add ../wt ...     → use: prismanage agent sync start <issue>
 *
 * 💡 Se você recebeu deny deste hook: use o comando prismanage sugerido na mensagem.
 *
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { parseCommand, invokesPrismanage, observesRawGitGh, nextWordAfterSub } from '../conditions/command-matches.mjs';
import { logCruObservation } from '../actions/log.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'prismanage-lock',
  events: ['PreToolUse'],
  priority: 100,
};

/** Tabela de redirecionamento (verbo cru → mensagem). */
const RULES_USE = {
  ghPrCreate: 'prismanage github sync pr <substring-do-titulo>',
  ghPrMerge: 'prismanage github sync done',
  ghIssueCreate: 'prismanage github make issue …',
  gitPush: 'prismanage github sync pr <substring>  (ou sync push)',
  worktreeAdd: 'prismanage agent sync start <issue> (cria worktree REGISTRADA no radar de colisao)',
};

/**
 * Decisão pura: devolve { use } do 1º verbo cru encontrado, ou null se permite.
 * @param {string} cmd
 * @returns {{ use: string } | null}
 */
export function decide(cmd) {
  if (invokesPrismanage(cmd)) return null;
  for (const seg of parseCommand(cmd)) {
    if (seg.cmd === 'gh') {
      // Match por ADJACÊNCIA (não posição fixa): flags globais antes do
      // subcomando (`gh -R owner/repo pr create`) deslocam os índices e
      // bypassariam um check `words[2]` (review c1, W1).
      const hasPrCreate = seg.words.some((w, i) => w === 'pr' && seg.words[i + 1] === 'create');
      const hasPrMerge = seg.words.some((w, i) => w === 'pr' && seg.words[i + 1] === 'merge');
      const hasIssueCreate = seg.words.some((w, i) => w === 'issue' && seg.words[i + 1] === 'create');
      if (hasPrCreate) return { use: RULES_USE.ghPrCreate };
      if (hasPrMerge) return { use: RULES_USE.ghPrMerge };
      if (hasIssueCreate) return { use: RULES_USE.ghIssueCreate };
    }
    if (seg.cmd === 'git' && seg.sub === 'push') return { use: RULES_USE.gitPush };
    if (seg.cmd === 'git' && seg.sub === 'worktree' && nextWordAfterSub(seg) === 'add') return { use: RULES_USE.worktreeAdd };
  }
  return null;
}

export function matches(input) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return decide(cmd) !== null || observesRawGitGh(cmd);
}

export function execute(input, { rule }) {
  const cmd = String(input.tool_input?.command || '');
  const hit = decide(cmd);

  // Log determinístico (best-effort, isolado)
  logCruObservation(cmd, !!hit);

  if (!hit) return null; // git/gh cru permitido (prismanage ou exceção)

  const message = rule?.message ||
    'Fluxo travado no prismanage: comando cru de publicacao detectado. Use: {use}.';
  return deny(message.replace('{use}', hit.use));
}

/**
 * rules/senescal-lock.mjs — Hook #2 "funnel".
 *
 * TRAVA comandos git/gh CRUS de publicação e redireciona para o senescal.
 * Mantém o pipeline (issue → branch → PR → merge → board, com review assinado)
 * sem ser burlado — nem depois de uma compactação.
 *
 * Regras (tabela de redirecionamento):
 *   gh pr create     → senescal github sync pr
 *   gh pr merge      → senescal github sync done
 *   gh issue create  → senescal github make issue
 *   git push         → senescal github sync pr / sync push
 *   git worktree add → senescal agent sync start
 *
 * Comandos que JÁ invocam o senescal são sempre permitidos (ele é dono
 * desses verbos). Log determinístico de git/gh cru: toda observação é
 * appendada em .senescal/git-gh-cru.log (mesmo se permitida).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * PARA AGENTES — COMO SE PORTAR:
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ✅ Comandos `senescal` NÃO são bloqueados por este hook — passam livremente.
 *    A linha `if (invokesSenescal(cmd)) return null;` garante bypass total.
 *
 * ❌ Este hook bloqueia APENAS git/gh CRU de publicação:
 *    - git push
 *    - gh pr create
 *    - gh pr merge
 *    - gh issue create
 *    - git worktree add
 *
 * ✅ Exemplos PERMITIDOS (passam por este hook sem bloqueio):
 *    - senescal github sync push
 *    - senescal github sync pr "fix"
 *    - senescal github sync done "fix"
 *    - senescal github make issue --title "..."
 *    - senescal agent sync start 42
 *    - senescal github check context
 *    - senescal list
 *    - git status / git log / git diff (read-only)
 *    - git add <arquivo> (stage específico)
 *    - git commit (em worktree isolada, não no dir principal em master)
 *
 * ❌ Exemplos BLOQUEADOS (use o equivalente senescal):
 *    - git push origin master         → use: senescal github sync push
 *    - gh pr create --title "..."     → use: senescal github sync pr "..."
 *    - gh pr merge 42                 → use: senescal github sync done "..."
 *    - git worktree add ../wt ...     → use: senescal agent sync start <issue>
 *
 * 💡 Se você recebeu deny deste hook: use o comando senescal sugerido na mensagem.
 *
 * Ver cheatsheet completo: .claude/hooks/HOOKS-CHEATSHEET.md
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { parseCommand, invokesSenescal, observesRawGitGh, nextWordAfterSub } from '../conditions/command-matches.mjs';
import { logCruObservation } from '../actions/log.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'senescal-lock',
  events: ['PreToolUse'],
  priority: 100,
};

/** Tabela de redirecionamento (verbo cru → mensagem). */
const RULES_USE = {
  ghPrCreate: 'senescal github sync pr <substring-do-titulo>',
  ghPrMerge: 'senescal github sync done',
  ghIssueCreate: 'senescal github make issue …',
  gitPush: 'senescal github sync pr <substring>  (ou sync push)',
  worktreeAdd: 'senescal agent sync start <issue> (cria worktree REGISTRADA no radar de colisao)',
};

/**
 * Decisão pura: devolve { use } do 1º verbo cru encontrado, ou null se permite.
 * @param {string} cmd
 * @returns {{ use: string } | null}
 */
export function decide(cmd) {
  if (invokesSenescal(cmd)) return null;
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

  if (!hit) return null; // git/gh cru permitido (senescal ou exceção)

  const message = rule?.message ||
    'Fluxo travado no senescal: comando cru de publicacao detectado. Use: {use}.';
  return deny(message.replace('{use}', hit.use));
}

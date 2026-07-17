#!/usr/bin/env node
/**
 * pretool-prismanage-lock.mjs — Hook PreToolUse (matcher: Bash) — #2 "funnel".
 *
 * TRAVA comandos git/gh CRUS de publicacao e redireciona para o prismanage,
 * para que o pipeline (issue -> branch -> PR -> merge -> board, com review
 * assinado) nao seja burlado — nem depois de uma compactacao que faz o agente
 * "esquecer" o fluxo. Quem nega e o harness, nao o modelo: e deterministico.
 *
 * Desacoplado: roda AO LADO de pretool-guard.mjs (outra responsabilidade:
 * arvore suja) e pretool-package-manager.mjs (gerenciador de pacote), sem
 * depender deles. PERMITE qualquer comando que ja invoque o prismanage.
 * Fail-open: erro -> exit 0.
 *
 * PRECISÃO (#163, SFF-020): decisao por SEGMENTO via tokenizador compartilhado
 * (hooks/lib/command-verbs.mjs). Literais em mensagem de commit, pattern de grep
 * ou echo NUNCA disparam — aspas sao mascaradas ANTES de segmentar (regressao
 * viva documentada na memoria `pretool-lock-commit-message`).
 */

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { invokesPrismanage, parseCommand, nextWordAfterSub } from './lib/command-verbs.mjs';

// Tabela de uso (redirecionamento verbo cru -> prismanage). A decisao decide()
// referencia estas chaves; remover/ajustar uma linha aqui desliga aquela trava.
export const RULES_USE = {
  ghPrCreate: 'prismanage github sync pr <substring-do-titulo>',
  ghPrMerge: 'prismanage github sync done',
  ghIssueCreate: 'prismanage github make issue …',
  gitPush: 'prismanage github sync pr <substring>  (ou sync push)',
  worktreeAdd: 'prismanage agent sync start <issue> (cria worktree REGISTRADA no radar de colisao)',
};

/**
 * Decisão pura (exportada para teste): devolve {use} do 1º verbo de publicação
 * cru encontrado num segmento REAL (fora de aspas), ou null se permite. Comandos
 * que já invocam o prismanage são sempre permitidos (ele é dono desses verbos).
 *
 * `gh` words incluem o próprio comando (words[0]==='gh'); `words[2]` é o
 * sub-subcomando (create/merge). Para `git worktree`, o `add` é o token após o
 * sub (nextWordAfterSub) — pode haver flags globais (-C) antes de `worktree`.
 * @param {string} cmd
 * @returns {{ use: string } | null} null = permite
 */
export function decide(cmd) {
  if (invokesPrismanage(cmd)) return null;
  for (const seg of parseCommand(cmd)) {
    if (seg.cmd === 'gh' && seg.sub === 'pr' && seg.words[2] === 'create') return { use: RULES_USE.ghPrCreate };
    if (seg.cmd === 'gh' && seg.sub === 'pr' && seg.words[2] === 'merge') return { use: RULES_USE.ghPrMerge };
    if (seg.cmd === 'gh' && seg.sub === 'issue' && seg.words[2] === 'create') return { use: RULES_USE.ghIssueCreate };
    if (seg.cmd === 'git' && seg.sub === 'push') return { use: RULES_USE.gitPush };
    if (seg.cmd === 'git' && seg.sub === 'worktree' && nextWordAfterSub(seg) === 'add') return { use: RULES_USE.worktreeAdd };
  }
  return null;
}

/** Protocolo do hook: lê o payload no stdin, decide, emite deny se bloquear. */
function main() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    const input = raw ? JSON.parse(raw) : {};
    if (input.tool_name !== 'Bash') process.exit(0);

    const hit = decide(String(input.tool_input?.command || ''));
    if (!hit) process.exit(0);

    const reason =
      'Fluxo travado no prismanage: comando cru de publicacao detectado. ' +
      'Use: ' + hit.use + '. ' +
      '(Mantem board + review assinado + diario sincronizados. Se precisar mesmo ' +
      'do comando cru, edite .claude/hooks/pretool-prismanage-lock.mjs.)';

    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: reason,
        },
      })
    );
    process.exit(0);
  } catch {
    // fail-open: bug na trava nunca bloqueia trabalho legitimo.
    process.exit(0);
  }
}

// Só roda o protocolo quando invocado como script (não no import do teste).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

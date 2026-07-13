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
 * arvore suja), sem depender dele. Regras = tabela editavel abaixo. PERMITE
 * qualquer comando que ja invoque o prismanage. Fail-open: erro -> exit 0.
 */

import fs from 'node:fs';

// Tabela de redirecionamento: verbo cru detectado -> equivalente prismanage.
// Remover UMA linha aqui desliga aquela trava (ex.: a de `git push`, que e a
// mais branda — o commit ja auto-pusha pelo VS Code por outro caminho).
const RULES = [
  { re: /\bgh\s+pr\s+create\b/, use: 'prismanage github sync pr <substring-do-titulo>' },
  { re: /\bgh\s+pr\s+merge\b/, use: 'prismanage github sync done' },
  { re: /\bgh\s+issue\s+create\b/, use: 'prismanage github make issue …' },
  { re: /\bgit\s+push\b/, use: 'prismanage github sync pr <substring>  (ou sync push)' },
  { re: /\bgit\s+worktree\s+add\b/, use: 'prismanage agent sync start <issue> (cria worktree REGISTRADA no radar de colisao)' },
];

try {
  const raw = fs.readFileSync(0, 'utf8');
  const input = raw ? JSON.parse(raw) : {};
  if (input.tool_name !== 'Bash') process.exit(0);

  const cmd = String(input.tool_input?.command || '');

  // Ja e prismanage -> deixa passar (ele e dono desses verbos internamente;
  // as chamadas git/gh internas dele sao subprocessos, nao chegam a este hook).
  if (/\bprismanage\b/.test(cmd)) process.exit(0);

  const hit = RULES.find((r) => r.re.test(cmd));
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

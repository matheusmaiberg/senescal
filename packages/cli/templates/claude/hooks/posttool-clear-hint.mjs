#!/usr/bin/env node
/**
 * posttool-clear-hint.mjs — Hook PostToolUse (matcher: Bash) — #3 "fronteira".
 *
 * Depois de um `prismanage github sync done` BEM-SUCEDIDO (issue mergeada), a
 * sessao chegou numa fronteira natural de contexto. Injeta um lembrete (via
 * additionalContext) para o agente sugerir ao humano rodar /clear antes da
 * proxima issue — o session-rehydrate re-injeta o estado depois. NUNCA bloqueia.
 *
 * Desacoplado, fail-open: qualquer erro -> exit 0.
 */

import fs from 'node:fs';

try {
  const raw = fs.readFileSync(0, 'utf8');
  const input = raw ? JSON.parse(raw) : {};
  if (input.tool_name !== 'Bash') process.exit(0);

  const cmd = String(input.tool_input?.command || '');
  // So a invocacao real casa "github sync done" — evita falso positivo em
  // comandos que apenas MENCIONAM "sync done" (grep, echo, docs).
  if (!/\bgithub\s+sync\s+done\b/.test(cmd)) process.exit(0);

  // Heuristica de sucesso: nao sinaliza fronteira se o merge obviamente falhou.
  const resp = JSON.stringify(input.tool_response || '').toLowerCase();
  if (/error|falhou|❌|abort|not\s+merged|nao\s+mergeou|denied/.test(resp)) process.exit(0);

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext:
          'FRONTEIRA DE CONTEXTO: uma issue acabou de ser mergeada (sync done). ' +
          'Sugira ao usuario rodar /clear antes de comecar a proxima issue — o hook ' +
          'session-rehydrate re-injeta branch/PR/board/fila automaticamente apos o clear, ' +
          'entao nada se perde. Protocolo: 1 issue = 1 sessao.',
      },
    })
  );
} catch {
  // fail-open
}

process.exit(0);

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
 *
 * PRECISÃO (#163, SFF-024): só a invocação REAL efetiva — isPrismanageInvocation
 * com excludeFlags --help/--dry-run. Echo/grep/literal entre aspas nunca disparam
 * (ocorrido com `sync done --help` mencionando a fronteira).
 */

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isPrismanageInvocation } from './lib/command-verbs.mjs';

/**
 * Decisão pura (exportada para teste): o comando é uma invocação REAL de
 * `prismanage github sync done` (sem --help/--dry-run)? Aceita `prismanage …` e
 * `node <path>/prismanage.mjs …`. Literais em echo/grep e flags de não-execução
 * não contam (aspas mascaradas antes de segmentar).
 * @param {string} cmd
 * @returns {boolean}
 */
export function shouldHint(cmd) {
  return isPrismanageInvocation(cmd, ['github', 'sync', 'done'], { excludeFlags: ['--help', '--dry-run'] });
}

/** Protocolo do hook: lê payload, decide, emite additionalContext se for o caso. */
function main() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    const input = raw ? JSON.parse(raw) : {};
    if (input.tool_name !== 'Bash') process.exit(0);

    const cmd = String(input.tool_input?.command || '');
    if (!shouldHint(cmd)) process.exit(0);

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
}

// Só roda o protocolo quando invocado como script (não no import do teste).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

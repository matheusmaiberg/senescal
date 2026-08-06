/**
 * hooks/lib/sensitive-commands.mjs — Mapa comando-sensível × persona-exigida.
 *
 * TG-05 (spec agent-comms, AC-023..026, issue #174). Lista os comandos que só
 * a persona `orquestrador` pode executar e devolve a persona exigida para um
 * comando dado. Pure data + pure function; ZERO side-effects, ZERO deps (além
 * do tokenizador compartilhado em ./command-verbs.mjs). Quem decide BLOCKING é
 * o hook (pretool-guard.mjs) — aqui é só a tabela canônica + decisão pura.
 *
 * PRECISÃO (herda do tokenizador): detecta o padrão REAL do comando, ignorando
 * literais entre aspas (mensagem de commit citando "gh pr merge" nunca dispara).
 * Formas de invocação do prismanage reconhecidas: ver prismanageTokens em
 * ./command-verbs.mjs — inclui os wrappers `pnpm exec/dlx prismanage` e
 * `pnpm prismanage` (review c1 #174, E1). Para `gh`, o par `pr`+`merge` é
 * detectado por ADJACÊNCIA nos words (não por posição fixa), cobrindo flags
 * globais antes do subcomando (`gh -R owner/repo pr merge`) (review c1, W1).
 *
 * BYPASSES CONHECIDOS E ACEITOS (review c1 #174, W2 — cinto de segurança, não
 * sandbox): `sh -c "…"` / `bash -lc "…"` (o comando sensível vira literal
 * mascarado), `eval …`, prefixo de env (`FOO=1 prismanage …` — 1ª palavra é a
 * atribuição), `command prismanage …` e o caminho absoluto do binário
 * (`/usr/bin/gh`, `…/node_modules/.bin/prismanage`). Todos derivam da decisão
 * de design do tokenizador (command-verbs.mjs: masking conservador, "não
 * reinventamos um shell completo") e valem para TODOS os hooks irmãos. O guard
 * bloqueia o caminho ÓBVIO e os desvios ativamente sugeridos pelo próprio
 * sistema; a autoridade real continua sendo o review + o registry auditável.
 *
 * `gh pr merge` é capturado MESMO tendo flags como --merge/--delete-branch; isso
 * é belt-and-suspenders — o pretool-prismanage-lock.mjs normalmente o redireciona
 * para `prismanage github sync done` antes deste gate, mas o persona-guard
 * dispara de qualquer forma caso o lock esteja desativado/ausente.
 *
 * Multi-projeto por construção: a persona exigida é a CHAVE `orquestrador`
 * (papel, não nome). Projetos sem `agents.personas.orquestrador` não terão
 * ninguém casando no registry → o hook fail-opens (AC-021).
 */

import { isPrismanageInvocation, parseCommand } from './command-verbs.mjs';

// Flags que descaracterizam uma execução real. Semântica verificada no próprio
// CLI (bin/prismanage.mjs): `--help`/`-h` em qualquer posição imprime ajuda SEM
// executar (parseArgs os trata sempre como boolean — nunca viram valor de outra
// flag); `--dry-run` não publica. Match EXATO por token — `--dry-run-predict-only`
// (que contém a substring) corretamente NÃO exclui.
export const NON_EXEC_FLAGS = ['--help', '-h', '--dry-run'];

/**
 * Tabela canônica de comandos sensíveis × persona exigida.
 * `command` é o rótulo exibido na mensagem de deny (AC-024 exige mensagem
 * específica nomeando o comando).
 */
export const RULES_PERSONA = {
  githubSyncDone:  { command: 'prismanage github sync done',  requiredPersona: 'orquestrador' },
  agentSyncFinish: { command: 'prismanage agent sync finish', requiredPersona: 'orquestrador' },
  agentSyncMerge:  { command: 'prismanage agent sync merge',  requiredPersona: 'orquestrador' },
  ghPrMerge:       { command: 'gh pr merge',                  requiredPersona: 'orquestrador' },
};

/**
 * Decide (pure) se o comando é sensível e exige persona específica.
 *
 * Casos cobertos (AC-023): `prismanage github sync done`,
 * `prismanage agent sync finish`, `prismanage agent sync merge`, `gh pr merge`.
 * Detecta via tokenizador compartilhado — literais entre aspas NUNCA disparam.
 *
 * @param {string} cmd
 * @returns {{ rule: string, command: string, requiredPersona: string } | null}
 *   null = comando não é sensível (permite)
 */
export function decideSensitiveCommand(cmd) {
  // `gh pr merge` (raw) — captura por segmento REAL (fora de aspas). Par
  // `pr`+`merge` por ADJACÊNCIA nos words (não posição fixa): flags globais
  // antes do subcomando (`gh -R owner/repo pr merge 42`) deslocam os índices
  // e bypassariam um check `words[2] === 'merge'` (review c1 #174, W1).
  for (const seg of parseCommand(cmd)) {
    if (seg.cmd !== 'gh') continue;
    const hasPrMerge = seg.words.some(
      (w, i) => w === 'pr' && seg.words[i + 1] === 'merge',
    );
    if (!hasPrMerge) continue;
    if (seg.words.some((w) => NON_EXEC_FLAGS.includes(w))) continue;
    return { rule: 'ghPrMerge', ...RULES_PERSONA.ghPrMerge };
  }

  // `prismanage X sync Y` — casa também com `node <path>/prismanage.mjs …`
  // (invocação direta do script em dev) e com os wrappers pnpm exec/dlx/
  // fallthrough, cortesia do tokenizador (prismanageTokens).
  if (isPrismanageInvocation(cmd, ['github', 'sync', 'done'],  { excludeFlags: NON_EXEC_FLAGS })) {
    return { rule: 'githubSyncDone',  ...RULES_PERSONA.githubSyncDone };
  }
  if (isPrismanageInvocation(cmd, ['agent', 'sync', 'finish'], { excludeFlags: NON_EXEC_FLAGS })) {
    return { rule: 'agentSyncFinish', ...RULES_PERSONA.agentSyncFinish };
  }
  if (isPrismanageInvocation(cmd, ['agent', 'sync', 'merge'],  { excludeFlags: NON_EXEC_FLAGS })) {
    return { rule: 'agentSyncMerge',  ...RULES_PERSONA.agentSyncMerge };
  }
  return null;
}

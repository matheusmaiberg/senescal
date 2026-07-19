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
 * Flags de não-execução (--help/-h/--dry-run) ignoram o comando — mesmo semântica
 * do pretool-prismanage-lock.mjs.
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

// Flags que descaracterizam uma execução real: --help só imprime; --dry-run
// não publica. Mesma semântica adotada em pretool-prismanage-lock.mjs.
const NON_EXEC_FLAGS = ['--help', '-h', '--dry-run'];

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
  // `gh pr merge` (raw) — captura por segmento REAL (fora de aspas). `words[2]`
  // é o sub-subcomando (`merge`); revisão: pretool-prismanage-lock.mjs usa o
  // mesmo index para o canal gh.
  for (const seg of parseCommand(cmd)) {
    if (seg.cmd === 'gh' && seg.sub === 'pr' && seg.words[2] === 'merge') {
      if (seg.words.some((w) => NON_EXEC_FLAGS.includes(w))) continue;
      return { rule: 'ghPrMerge', ...RULES_PERSONA.ghPrMerge };
    }
  }

  // `prismanage X sync Y` — casa também com `node <path>/prismanage.mjs …`
  // (invocação direta do script em dev), cortesia do tokenizador.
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

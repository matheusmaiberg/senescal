/**
 * agent/phase.mjs — Comando `agent phase <fase>` + meta-comandos `current`/`next`.
 *
 * Implementa 11 fases (discover → review) + done (estado final) + 2 meta-comandos.
 * Cada fase atualiza o registry (.prismanage/registry/sessions.json).
 *
 * Uso:
 *   prismanage agent phase discover    # fase 1 — descobrir necessidade
 *   prismanage agent phase context     # fase 2 — check context + queue
 *   prismanage agent phase create      # fase 3 — criar issue com playbook
 *   prismanage agent phase validate    # fase 4 — check playbook + gates
 *   prismanage agent phase start       # fase 5 — sync start (branch)
 *   prismanage agent phase implement   # fase 6 — implementador codifica
 *   prismanage agent phase gates       # fase 7 — tsc + testes + prisma validate
 *   prismanage agent phase commit      # fase 8 — git add + commit
 *   prismanage agent phase push        # fase 9 — sync push
 *   prismanage agent phase pr          # fase 10 — sync pr
 *   prismanage agent phase review      # fase 11 — pr-reviewer
 *   prismanage agent phase done        # estado final (review approve + sync done)
 *   prismanage agent phase current     # mostra fase atual da sessão
 *   prismanage agent phase next        # avança para próxima fase
 */

import {
  setSessionPhase,
  getSessionPhase,
  getNextPhase,
  isValidPhase,
  PHASES,
} from './lib/phase-registry.mjs';

/**
 * Resolve o sessionId atual (path do working dir).
 * @returns {string}
 */
function getCurrentSessionId() {
  return process.cwd().replace(/\\/g, '\\').toLowerCase();
}

/**
 * Mapeia fase para próximo comando sugerido.
 * @param {string} phase
 * @returns {string}
 */
function suggestNextCommand(phase) {
  const suggestions = {
    discover: 'prismanage github check context',
    context: 'prismanage github check queue',
    create: 'prismanage github make issue --title "..." --body-file ...',
    validate: 'prismanage github check playbook <N>',
    start: 'prismanage github sync start <N>',
    implement: 'implementador codifica (subagente)',
    gates: 'tsc --noEmit && pnpm test && prisma validate',
    commit: 'git add <arquivos> && git commit -m "..."',
    push: 'prismanage github sync push',
    pr: 'prismanage github sync pr "<substring>"',
    review: 'pr-reviewer revisa diff',
    done: 'prismanage github sync done "<substring>"',
  };
  return suggestions[phase] || 'N/A';
}

/**
 * Meta-comando: mostra fase atual da sessão.
 */
function current() {
  const sessionId = getCurrentSessionId();
  const phase = getSessionPhase(sessionId);

  if (!phase) {
    console.log('Nenhuma fase ativa. Use `prismanage agent phase discover` para iniciar.');
    return;
  }

  const idx = PHASES.indexOf(phase);
  const total = PHASES.length;

  console.log(`Fase atual: ${phase} (${idx + 1}/${total})`);
  console.log(`Próximo comando sugerido: ${suggestNextCommand(phase)}`);
}

/**
 * Meta-comando: avança para próxima fase.
 */
function next() {
  const sessionId = getCurrentSessionId();
  const phase = getSessionPhase(sessionId);

  if (!phase) {
    console.log('Nenhuma fase ativa. Use `prismanage agent phase discover` para iniciar.');
    return;
  }

  const nextPhase = getNextPhase(phase);
  if (!nextPhase) {
    console.log(`Já está na última fase (${phase}). Use \`prismanage agent phase done\` para finalizar.`);
    return;
  }

  setSessionPhase(sessionId, nextPhase);
  console.log(`Fase avançada: ${phase} → ${nextPhase}`);
  console.log(`Próximo comando sugerido: ${suggestNextCommand(nextPhase)}`);
}

/**
 * Define uma fase específica (para debug/recuperação).
 * @param {string} phase
 */
function setPhase(phase) {
  if (!isValidPhase(phase)) {
    console.error(`Fase inválida: ${phase}`);
    console.error(`Fases válidas: ${PHASES.join(', ')}`);
    process.exit(1);
  }

  const sessionId = getCurrentSessionId();
  setSessionPhase(sessionId, phase);
  console.log(`Fase definida: ${phase}`);
  console.log(`Próximo comando sugerido: ${suggestNextCommand(phase)}`);
}

/**
 * Ponto de entrada do comando `agent phase`.
 * @param {string[]} args
 */
export default function agentPhase(args) {
  const subcommand = args[0];

  if (!subcommand) {
    console.error('Uso: prismanage agent phase <fase|current|next>');
    console.error(`Fases válidas: ${PHASES.join(', ')}`);
    console.error('Meta-comandos: current, next');
    process.exit(1);
  }

  if (subcommand === 'current') {
    current();
  } else if (subcommand === 'next') {
    next();
  } else if (isValidPhase(subcommand)) {
    setPhase(subcommand);
  } else {
    console.error(`Subcomando inválido: ${subcommand}`);
    console.error(`Fases válidas: ${PHASES.join(', ')}`);
    console.error('Meta-comandos: current, next');
    process.exit(1);
  }
}

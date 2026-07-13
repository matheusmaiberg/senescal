#!/usr/bin/env node
/**
 * session-rehydrate.mjs — Hook SessionStart (#1: "clear sem perda", multi-agente).
 *
 * Quando a sessao (re)inicia por /clear ou /compact — os eventos em que o
 * HISTORICO foi descartado — re-injeta PONTEIROS (estado + registro de agentes)
 * para o agente saber onde parou SEM custar 150k de contexto. ESCOPADO ao
 * branch/worktree: num branch de thread injeta o proximo passo DELE (do check
 * context); so no papel orquestrador (master/detached) injeta a fila global.
 * Assim N agentes paralelos nao recebem o mesmo ponteiro global errado.
 * Fonte de verdade = GitHub (via prismanage), nao a conversa.
 *
 * Desacoplado: arquivo proprio, uma responsabilidade, roda ao lado do
 * session-guard sem depender dele. Fail-open: qualquer erro -> exit 0 silencioso.
 */

import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

// prismanage global via PATH (string unica + shell:true = resolve .cmd no Windows).
function pm(sub) {
  const r = spawnSync('prismanage ' + sub, { shell: true, encoding: 'utf8', timeout: 20000 });
  return (r.stdout || '') + (r.stderr || '');
}

// git no cwd da sessao (resolve o branch/worktree ATUAL deste agente).
function git(args) {
  const r = spawnSync('git ' + args, { shell: true, encoding: 'utf8', timeout: 5000 });
  return (r.stdout || '').trim();
}

try {
  const raw = fs.readFileSync(0, 'utf8');
  const input = raw ? JSON.parse(raw) : {};
  const source = String(input.source || '');

  // So re-hidrata quando o historico foi realmente descartado.
  // (startup/resume ja tem contexto; nao paga o custo do fetch.)
  if (source !== 'clear' && source !== 'compact') process.exit(0);

  // Papel deste agente: orquestrador (master ou detached HEAD) vs thread (qualquer
  // outro branch: agent/N, feat/issue-N, ...). Escopo do ponteiro depende disso.
  const branch = git('rev-parse --abbrev-ref HEAD');
  const isOrchestrator = branch === 'master' || branch === 'HEAD' || branch === '';

  // Ponteiro 1: estado — check context ja e branch-scoped pelo cwd (PR/review DESTE thread).
  let ctxMsg = '';
  try {
    ctxMsg = JSON.parse(pm('github check context --json')).results[0].message;
  } catch {
    /* degrade silencioso */
  }

  // Ponteiro 2: registro de agentes (voce e 1 de N) — SEMPRE, mata a colisao/confusao.
  let roster = '';
  try {
    const l = pm('agent check list').split(/\r?\n/);
    const summary = l.find((x) => x.includes('agente(s) ativo'));
    if (summary) roster = summary.replace(/^[\s✓•⚠]+/, '').trim();
  } catch {
    /* degrade silencioso */
  }

  // Ponteiro 3: proximo da FILA GLOBAL do milestone ativo — SO no papel orquestrador.
  // Num branch de thread o "proximo" vem do proprio check context (tem PR? review?),
  // NAO da fila global — senao N-1 agentes recebem o ponteiro global errado.
  let next = '';
  if (isOrchestrator) {
    try {
      const q = pm('github check queue');
      const line = q.split(/\r?\n/).find((x) => x.includes('próximo') || x.includes('proximo'));
      if (line) next = line.trim();
    } catch {
      /* degrade silencioso */
    }
  }

  if (!ctxMsg && !next && !roster) process.exit(0); // nada util -> silencio total

  const role = isOrchestrator ? 'ORQUESTRADOR (master/detached)' : ('AGENTE do thread ' + branch);
  const lines = ['🧭 [prismanage] Re-hidratado apos ' + source + ' — papel: ' + role + ' (estado vem do GitHub):'];
  if (ctxMsg) lines.push('  • Estado: ' + ctxMsg);
  if (roster) lines.push('  • Agentes ativos: ' + roster);
  if (next) lines.push('  • ' + next);
  if (isOrchestrator) {
    lines.push('  • Orquestrador: NAO implemente aqui. Trabalho isolado em worktree via `prismanage agent sync start <issue>`.');
  } else {
    lines.push('  • Voce e dono deste thread — o proximo passo vem do Estado acima (sync pr/done). NAO pegue a fila global.');
  }
  process.stdout.write(lines.join('\n') + '\n');
} catch {
  // fail-open: bug no hook nunca trava a sessao.
}

process.exit(0);

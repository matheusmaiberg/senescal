#!/usr/bin/env node
/**
 * pretool-guard.mjs — Hook PreToolUse (matcher: Bash). Anti-colisao multi-sessao.
 *
 * Dois gates, ambos SO no working dir PRINCIPAL (numa worktree isolada o agente
 * e dono da arvore -> isMain false -> nunca bloqueia):
 *
 *   Gate 1 (arvore suja): BLOQUEIA git de sync/reescrita (stash/pull/merge/
 *   rebase/checkout/switch/reset --hard) quando o dir principal esta SUJO — o
 *   caso que gerou o stash-pop conflitante no calendar.tsx.
 *
 *   Gate 2 (comecar isolado/detached): BLOQUEIA INICIAR trabalho (git checkout -b /
 *   switch -c / commit) no dir principal quando ele esta numa BRANCH PROTEGIDA,
 *   ATRAS da integracao, ou NAO ESTIVER DETACHED no topo dela — os sinais de que
 *   2 sessoes vao se atropelar no mesmo HEAD (foi o que embaralhou os commits do
 *   #47: um `git checkout -b` em cima de master enquanto outra sessao trabalhava).
 *   Redireciona para `agent sync start`, que da uma worktree isolada E registra
 *   no radar. NAO dispara em `dirty` sozinho: ter mudancas nao-commitadas e normal
 *   ao commitar numa worktree solo — esse caso e do Gate 1 (verbos de sync).
 *
 * Fail-open: qualquer erro -> exit 0 (permite). So nega com sinais explicitos.
 */

import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

// Verbos git que corrompem uma arvore suja (sync/reescrita).
const RISKY_VERB = /\bgit\s+(stash|pull|merge|rebase|checkout|switch)\b/;
const RISKY_RESET = /\bgit\s+reset\s+--hard\b/;

// Verbos que INICIAM trabalho: criar branch (checkout -b/-B, switch -c/-C/
// --create) ou commitar. No dir principal sob risco de colisao -> worktree.
const BRANCH_CREATE = /\bgit\s+checkout\s+-\w*[bB]\b|\bgit\s+switch\s+(-\w*[cC]\b|--create\b)/;
const GIT_COMMIT = /\bgit\s+commit\b/;

// prismanage global (o CLI e um pacote npm; invocar via PATH com shell:true —
// string unica p/ resolver o .cmd no Windows sem DEP0190).
function checkSession(fast) {
  const sub = 'agent check session --json' + (fast ? ' --fast' : '');
  const r = spawnSync('prismanage ' + sub, { shell: true, encoding: 'utf8', timeout: 15000 });
  try {
    return JSON.parse(r.stdout).results[0];
  } catch {
    return null; // degrade -> null = permite
  }
}

function deny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    })
  );
}

try {
  const raw = fs.readFileSync(0, 'utf8');
  const input = raw ? JSON.parse(raw) : {};

  // So mexemos com Bash.
  if (input.tool_name !== 'Bash') process.exit(0);

  const cmd = String(input.tool_input?.command || '');

  const risky = RISKY_VERB.test(cmd) || RISKY_RESET.test(cmd);
  const starting = BRANCH_CREATE.test(cmd) || GIT_COMMIT.test(cmd);

  // Nada arriscado nem de inicio de trabalho -> permite sem chamar prismanage.
  if (!risky && !starting) process.exit(0);

  // Checa LOCAL (fast, sem rede).
  const res = checkSession(true);

  // Sem sinais, ou worktree isolada -> permite (fail-open / dono da arvore).
  if (!res || !res.signals || res.signals.isMain !== true) process.exit(0);

  // Gate 1: sync/reescrita no dir principal com arvore suja.
  if (risky && res.signals.dirty === true) {
    deny(
      `prismanage: '${cmd}' no working dir PRINCIPAL com árvore suja pode gerar ` +
      `conflito/stash-pop (foi o que quebrou o calendar.tsx). ` +
      `${res.fix_hint || 'Use uma worktree isolada (prismanage agent sync start <nome>).'}`
    );
    process.exit(0);
  }

  // Gate 2: iniciar trabalho (branch/commit) no dir principal em branch
  // protegida, atras da integracao, ou nao detached no topo dela -> comece isolado.
  if (starting && (res.signals.onProtected === true || res.signals.behind > 0 || res.signals.detached === false)) {
    const reason = res.signals.detached === false
      ? `não está detached no topo de ${res.signals.branch || 'master/main'}`
      : 'risco de colisão multi-sessão — 2 sessões dividem o mesmo HEAD e uma atropela a outra (foi o que embaralhou os commits do #47)';
    deny(
      `prismanage: iniciar trabalho (branch/commit) no working dir PRINCIPAL com ` +
      `${reason}. Comece isolado: ` +
      `prismanage agent sync start <issue> (worktree própria + registro no radar). ` +
      `Numa worktree isolada este gate não dispara. ${res.fix_hint || ''}`
    );
    process.exit(0);
  }

  // Arvore limpa / em dia, ou check falhou -> permite (fail-open).
  process.exit(0);
} catch {
  // fail-open: bug no guard nunca bloqueia trabalho legitimo.
  process.exit(0);
}

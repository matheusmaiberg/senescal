#!/usr/bin/env node
/**
 * pretool-guard.mjs — Hook PreToolUse (matcher: Bash). Anti-colisao multi-sessao.
 *
 * BLOQUEIA operacoes git de sync/reescrita (stash/pull/merge/rebase/checkout/
 * switch/reset --hard) quando o working dir PRINCIPAL (compartilhado) esta SUJO
 * — o caso que gerou o conflito de stash-pop no calendar.tsx. Numa worktree
 * isolada (nao-principal) NAO bloqueia: ali o agente e dono da arvore. So invoca
 * o prismanage para esses verbos arriscados (hot-path rapido para o resto).
 *
 * Fail-open: qualquer erro -> exit 0 (permite). So nega com sinais explicitos
 * (res.signals.isMain && res.signals.dirty).
 */

import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

// Verbos git que corrompem uma arvore suja (sync/reescrita).
const RISKY_VERB = /\bgit\s+(stash|pull|merge|rebase|checkout|switch)\b/;
const RISKY_RESET = /\bgit\s+reset\s+--hard\b/;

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

try {
  const raw = fs.readFileSync(0, 'utf8');
  const input = raw ? JSON.parse(raw) : {};

  // So mexemos com Bash.
  if (input.tool_name !== 'Bash') process.exit(0);

  const cmd = String(input.tool_input?.command || '');

  // Verbo nao-arriscado -> permite sem nem chamar o prismanage (rapido).
  if (!RISKY_VERB.test(cmd) && !RISKY_RESET.test(cmd)) process.exit(0);

  // Verbo arriscado: checa LOCAL (fast, sem rede).
  const res = checkSession(true);

  // Bloqueia SOMENTE no dir PRINCIPAL e com a arvore comprovadamente suja.
  // (Worktree isolada -> isMain false -> permite: e o trabalho proprio do agente.)
  if (res && res.signals && res.signals.isMain === true && res.signals.dirty === true) {
    const reason =
      `prismanage: '${cmd}' no working dir PRINCIPAL com árvore suja pode gerar ` +
      `conflito/stash-pop (foi o que quebrou o calendar.tsx). ` +
      `${res.fix_hint || 'Use uma worktree isolada (prismanage agent sync start <nome>).'}`;
    const payload = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    };
    process.stdout.write(JSON.stringify(payload));
    process.exit(0);
  }

  // Arvore limpa, ou check falhou -> permite (fail-open).
  process.exit(0);
} catch {
  // fail-open: bug no guard nunca bloqueia trabalho legitimo.
  process.exit(0);
}

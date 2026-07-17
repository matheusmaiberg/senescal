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
 *   #47). Redireciona para `agent sync start`.
 *
 * Fail-open: qualquer erro -> exit 0 (permite). So nega com sinais explicitos.
 *
 * PRECISÃO (#163, SFF-022): classifyCommand por SEGMENTO via tokenizador
 * compartilhado (hooks/lib/command-verbs.mjs). Literais em grep/echo nunca viram
 * verbo (aspas mascaradas). REGRA DO ALVO -C: um `git -C <path>` cujo alvo
 * resolve FORA do cwd da sessao e ignorado pelos gates — a operacao age noutra
 * arvore, cujo dono e outro agente. Alvo ausente ou apontando ao proprio cwd
 * (`.`, path absoluto == cwd) → gates valem (fecha a evasao git -C <mainDir>
 * commit rodando do mainDir). `res.signals.isMain` continua decidindo se os
 * gates se aplicam a SESSAO, como antes.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseCommand } from './lib/command-verbs.mjs';

// Verbos git que corrompem uma arvore suja (sync/reescrita). checkout/switch
// PUROS entram aqui (risky no Gate 1); com flag de criacao (-b/-B/-c/-C) viram
// 'starting' (abaixo) em vez de risky.
export const RISKY_GIT_SUBS = new Set(['stash', 'pull', 'merge', 'rebase', 'checkout', 'switch']);

/** Letras de flags curtas presentes no segmento (ex.: -b, -pb → {'b','p'}). */
function shortFlagChars(words) {
  const chars = new Set();
  for (const w of words) {
    const m = /^-([a-zA-Z]+)$/.exec(w);
    if (m) for (const c of m[1]) chars.add(c);
  }
  return chars;
}

/**
 * Classifica o comando para os 2 gates (pura, exportada para teste).
 *
 * - risky: sub ∈ RISKY_GIT_SUBS (sem flag de criacao), OU `reset` com --hard.
 * - starting: `commit`, OU `checkout` com -b/-B, OU `switch` com -c/-C/--create.
 * - checkout/switch com flag de criacao viram SOMENTE starting (nao risky);
 *   PUROS continuam risky (Gate 1, como antes).
 *
 * REGRA DO ALVO -C: segmento git com `gitDirTarget` que resolve FORA do cwd e
 * IGNORADO (outro dono). mainDir ausente/igual ao cwd → gates valem.
 * @param {string} cmd
 * @param {{ cwd?: string, mainDir?: string|null }} [opts] — resolução de path relativo ao cwd
 * @returns {{ risky: boolean, starting: boolean }}
 */
export function classifyCommand(cmd, { cwd = process.cwd(), mainDir = null } = {}) {
  void mainDir; // o hook não conhece o main dir barato; a regra usa só o cwd (ver docstring).
  let risky = false;
  let starting = false;
  const cwdAbs = path.resolve(cwd);

  for (const seg of parseCommand(cmd)) {
    if (seg.cmd !== 'git' || !seg.sub) continue;

    // REGRA DO ALVO -C: git numa árvore != cwd → ignora gates desse segmento.
    if (seg.gitDirTarget !== null && path.resolve(cwd, seg.gitDirTarget) !== cwdAbs) continue;

    const flags = shortFlagChars(seg.words);
    const createsBranch = flags.has('b') || flags.has('B');
    const createsSwitch = flags.has('c') || flags.has('C') || seg.words.includes('--create');

    if (seg.sub === 'reset') {
      if (seg.words.includes('--hard')) risky = true;
    } else if (seg.sub === 'checkout') {
      if (createsBranch) starting = true; else risky = true;
    } else if (seg.sub === 'switch') {
      if (createsSwitch) starting = true; else risky = true;
    } else if (RISKY_GIT_SUBS.has(seg.sub)) {
      risky = true;
    }

    if (seg.sub === 'commit') starting = true;
  }

  return { risky, starting };
}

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

function main() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    const input = raw ? JSON.parse(raw) : {};

    // So mexemos com Bash.
    if (input.tool_name !== 'Bash') process.exit(0);

    const cmd = String(input.tool_input?.command || '');
    // O payload do Claude Code pode trazer cwd; senão, cai no cwd do hook.
    const cwd = input.cwd || process.cwd();
    const { risky, starting } = classifyCommand(cmd, { cwd });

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
}

// Só roda o protocolo quando invocado como script (não no import do teste).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

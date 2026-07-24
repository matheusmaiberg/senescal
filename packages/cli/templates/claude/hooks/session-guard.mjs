#!/usr/bin/env node
/**
 * session-guard.mjs — Hook SessionStart (anti-colisao multi-sessao + identidade
 * + inbox do mailbox).
 *
 * Roda uma vez por sessao. So WARN (injeta aviso no contexto via stdout);
 * NUNCA bloqueia. Usa `prismanage agent check session --json` COM fetch
 * (a verificacao de rede cara cabe aqui, fora do hot-path por-comando).
 *
 * Identidade (TG-16/TG-17, spec agent-comms): registra a sessao no registry de
 * personas (`prismanage agent sync session register` → .prismanage/sessions.json,
 * round-robin sobre agents.personas do config), injeta a persona atribuida no
 * contexto e seta o titulo da tab do terminal via escape OSC 0. Contraparte de
 * saida: stop-guard.mjs (SessionEnd) remove a sessao e libera a persona.
 *
 * Inbox (TG-04, AC-032): após registrar a identidade, lê o mailbox do spoke
 * (`.prismanage/agent-comms/<role>-inbox.md`) e injeta mensagens pendentes no
 * contexto da sessão. Âncora de path: worktree PRINCIPAL (a mesma do
 * session-registry e do mailbox — ver agent/lib/mailbox.mjs). Parser direto do
 * formato `timestamp | de | tipo | conteúdo` (formato público e estável,
 * documentado em agent/lib/mailbox.mjs como contrato do arquivo). Sem deps.
 *
 * Degrada gracioso: qualquer erro -> exit 0 silencioso (fail-open) — EXCETO
 * quando o proprio `prismanage` nao resolve no PATH, caso em que avisa 1x
 * (senao a ausencia do CLI vira um "hook fantasma": carregado, nunca falha,
 * nunca avisa nada — parece que os hooks nao existem).
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// prismanage global (o CLI e um pacote npm; invocar via PATH com shell:true —
// string unica p/ resolver o .cmd no Windows sem DEP0190).
function checkSession(fast, cwd) {
  const sub = 'agent check session --json' + (fast ? ' --fast' : '');
  const r = spawnSync('prismanage ' + sub, { shell: true, encoding: 'utf8', timeout: 15000, cwd });
  try {
    return JSON.parse(r.stdout).results[0];
  } catch {
    return null; // degrade -> null = silencioso
  }
}

// Distingue "prismanage nao encontrado no PATH" (comando nunca resolveu) de
// "prismanage rodou e falhou por outro motivo" (isso fica por conta do
// degrade silencioso normal de checkSession). So dispara 1x por sessao aqui.
function prismanageMissing() {
  const r = spawnSync('prismanage --version', { shell: true, encoding: 'utf8', timeout: 5000 });
  if (r.error) return true;
  if (r.status !== 0 && !r.stdout) return true;
  return false;
}

function checkGhScopes() {
  const REQUIRED = ['project'];
  try {
    const r = spawnSync('gh', ['auth', 'status'], { encoding: 'utf8', timeout: 8000 });
    const out = r.stdout + r.stderr;
    const m = out.match(/Token scopes:\s*(.+)/i);
    if (!m) return;
    const current = m[1].split(',').map((s) => s.trim().replace(/['"]/g, ''));
    const missing = REQUIRED.filter((s) => !current.includes(s));
    if (missing.length > 0) {
      process.stdout.write(
        `⚠️ [gh] Scopes faltando: ${missing.join(', ')}\n` +
        `→ gh auth refresh -s ${missing.join(',')}\n`
      );
    }
  } catch {
    // fail-open
  }
}

// ── Identidade da sessao (TG-16/TG-17) ───────────────────────────────────────

// session_id do Claude Code e um UUID; validar evita injecao no shell:true.
const SESSION_ID_RE = /^[A-Za-z0-9_.-]{8,128}$/;

/**
 * Registra a sessao no registry de personas (round-robin) e devolve o payload
 * do plugin (`{ persona, provider, session, reused }`) ou null (degrade mudo).
 * O provider e detectado pelo proprio CLI via env herdada (ANTHROPIC_*).
 */
function registerIdentity(sessionId, cwd) {
  if (!SESSION_ID_RE.test(sessionId)) return null;
  let cmd = 'prismanage agent sync session register ' + sessionId + ' --json';
  if (cwd && !cwd.includes('"')) cmd += ' --worktree "' + cwd + '"';
  const r = spawnSync(cmd, { shell: true, encoding: 'utf8', timeout: 15000 });
  try {
    return JSON.parse(r.stdout).results[0];
  } catch {
    return null;
  }
}

/**
 * Seta o titulo da tab do terminal (escape OSC 0: ESC ] 0 ; titulo BEL).
 * Escreve no stream que for TTY — NUNCA no stdout nao-TTY (stdout do hook
 * SessionStart vira contexto do modelo; bytes de escape la seriam lixo).
 */
function setTerminalTitle(title) {
  const seq = '\x1b]0;' + title + '\x07';
  try {
    if (process.stderr.isTTY) process.stderr.write(seq);
    else if (process.stdout.isTTY) process.stdout.write(seq);
    else fs.writeSync(2, seq); // best-effort: stderr mesmo sem TTY (harness repassa)
  } catch {
    // fail-open
  }
}

// ── Inbox (TG-04, AC-032) ─────────────────────────────────────────────────────

/**
 * Caminho da worktree PRINCIPAL via `git worktree list --porcelain` (primeira
 * entrada — ver agent/lib/worktree.mjs mainWorktreePath, decisão D-02). O hook
 * é isolado (não pode importar de src/), então reimplementa o spawn de forma
 * minimal. Fora de repo git → null (caller falha-open).
 * @returns {string|null}
 */
function mainWorktreePath() {
  const r = spawnSync('git worktree list --porcelain', {
    shell: true,
    encoding: 'utf8',
    timeout: 5000,
  });
  if (r.status !== 0 || !r.stdout) return null;
  const m = r.stdout.match(/^worktree\s+(.+)$/m);
  return m ? m[1].trim() : null;
}

/**
 * Lê o mailbox de um spoke (papel) e injeta mensagens pendentes no contexto
 * da sessão (stdout). Parser direto do formato
 * `<timestamp ISO> | <de> | <tipo> | <conteúdo>` — contrato público e estável
 * documentado em agent/lib/mailbox.mjs. Sem deps/imports externos (o hook é
 * isolado da árvore src/).
 *
 * Falha-open: arquivo ausente, formato corrompido, erro de I/O → nada injetado,
 * sessão segue normalmente (já há identidade injetada acima).
 *
 * @param {string} spoke — role da persona (ex.: 'implementor')
 */
function injectMailbox(spoke) {
  if (!spoke) return;
  const mainPath = mainWorktreePath();
  if (!mainPath) return; // fora de repo git → sem mailbox
  const file = path.join(mainPath, '.prismanage', 'agent-comms', `${spoke}-inbox.md`);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf-8');
  } catch {
    return; // arquivo ausente = sem inbox pendente
  }
  // Parse tolerante: só linhas com 4 campos (timestamp | de | tipo | conteúdo).
  // `content` pode conter " | " literal — rejuntado (mesmo parser de mailbox.mjs).
  const messages = raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(' | ');
      if (parts.length < 4) return null;
      const [timestamp, from, type, ...rest] = parts;
      return { timestamp, from, type, content: rest.join(' | ') };
    })
    .filter(Boolean);

  if (messages.length === 0) return;

  // Mostra as últimas 5 (recentes no topo do contexto). Mais que isso polui;
  // o histórico completo está no arquivo (o agente pode `cat` se precisar).
  const recent = messages.slice(-5);
  const lines = recent.map(
    (m) => `  • [${m.type}] ${m.from}: ${m.content}`
  );
  process.stdout.write(
    `📬 [prismanage] Inbox pendente para ${spoke} (${messages.length} mensagem(ns), ` +
    `últimas ${recent.length}):\n${lines.join('\n')}\n`
  );
}

try {
  // Le stdin (payload do hook): session_id + cwd alimentam o registro de identidade.
  const raw = fs.readFileSync(0, 'utf8');
  const input = raw ? JSON.parse(raw) : {};

  if (prismanageMissing()) {
    process.stdout.write(
      '⚠️ [prismanage] CLI não encontrado no PATH desta máquina — os hooks de ' +
      'sessão (colisão multi-sessão, rehydrate pós /clear) vão rodar mudos até isso ' +
      'ser corrigido.\n' +
      '→ pnpm add -g prismanage  (ou, a partir do monorepo: cd packages/cli && pnpm link --global)\n'
    );
    process.exit(0);
  }

  checkGhScopes();

  // Identidade: registra no registry (round-robin sobre agents.personas),
  // injeta a persona no contexto e estampa o titulo da tab do terminal.
  const identity = registerIdentity(String(input.session_id || ''), String(input.cwd || ''));
  if (identity && identity.persona) {
    const p = identity.persona;
    const provider = identity.provider || 'unknown';
    setTerminalTitle(p.name + ' (' + provider + ')');
    process.stdout.write(
      '🪪 [prismanage] Identidade desta sessão: ' + p.name +
      (p.title ? ' — ' + p.title : '') +
      ' (role ' + p.role + ', provider ' + provider + ').\n' +
      'Assine como ' + p.name + '. Registry: .prismanage/sessions.json ' +
      '(fonte automática; docs/agent-coordination/SESSIONS.md está deprecated).\n'
    );

    // Inbox (TG-04, AC-032): injeta mensagens pendentes do mailbox do spoke.
    // O spoke é o ROLE da persona atribuída (mailbox por papel, não por nome).
    injectMailbox(p.role);
  } else {
    // AC-021: sem registry/persona → "desconhecido" + aviso. Nunca bloqueia.
    process.stdout.write(
      '⚠️ [prismanage] Persona desconhecida — sem entrada livre no registry ' +
      '(.prismanage/sessions.json). Comandos sensíveis (sync done, agent sync ' +
      'finish/merge, gh pr merge) seguem permitidos por fail-open, mas a sessão ' +
      'não tem autoridade verificável.\n'
    );
  }

  const cwd = input.cwd || process.cwd();
  const res = checkSession(false, cwd); // COM fetch (once-per-session)

  if (res && res.ok === false) {
    const details = (res.details || []).map((d) => '  ' + d).join('\n');
    const out =
      `⚠️ [prismanage] Risco de colisao multi-sessao: ${res.message}\n` +
      `${details}\n` +
      `→ ${res.fix_hint}`;
    process.stdout.write(out + '\n');
  }
  // Caso contrario: silencio total quando seguro.
} catch {
  // fail-open: nunca lanca, nunca bloqueia.
}

process.exit(0);

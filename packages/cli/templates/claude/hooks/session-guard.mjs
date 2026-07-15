#!/usr/bin/env node
/**
 * session-guard.mjs — Hook SessionStart (anti-colisao multi-sessao).
 *
 * Roda uma vez por sessao. So WARN (injeta aviso no contexto via stdout);
 * NUNCA bloqueia. Usa `prismanage agent check session --json` COM fetch
 * (a verificacao de rede cara cabe aqui, fora do hot-path por-comando).
 *
 * Degrada gracioso: qualquer erro -> exit 0 silencioso (fail-open) — EXCETO
 * quando o proprio `prismanage` nao resolve no PATH, caso em que avisa 1x
 * (senao a ausencia do CLI vira um "hook fantasma": carregado, nunca falha,
 * nunca avisa nada — parece que os hooks nao existem).
 */

import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

// prismanage global (o CLI e um pacote npm; invocar via PATH com shell:true —
// string unica p/ resolver o .cmd no Windows sem DEP0190).
function checkSession(fast) {
  const sub = 'agent check session --json' + (fast ? ' --fast' : '');
  const r = spawnSync('prismanage ' + sub, { shell: true, encoding: 'utf8', timeout: 15000 });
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

try {
  // Le stdin (payload do hook). Nao usamos campos especificos, mas drenamos.
  const raw = fs.readFileSync(0, 'utf8');
  raw ? JSON.parse(raw) : {};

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

  const res = checkSession(false); // COM fetch (once-per-session)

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

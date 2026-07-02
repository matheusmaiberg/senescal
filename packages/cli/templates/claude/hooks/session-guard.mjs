#!/usr/bin/env node
/**
 * session-guard.mjs — Hook SessionStart (anti-colisao multi-sessao).
 *
 * Roda uma vez por sessao. So WARN (injeta aviso no contexto via stdout);
 * NUNCA bloqueia. Usa `prismanage agent check session --json` COM fetch
 * (a verificacao de rede cara cabe aqui, fora do hot-path por-comando).
 *
 * Degrada gracioso: qualquer erro -> exit 0 silencioso (fail-open).
 * Auto-localiza o repo via import.meta.url (sem depender de env).
 */

import fs from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url)); // <root>/.claude/hooks
const ROOT = nodePath.resolve(__dirname, '..', '..'); // <root>
const PRISMANAGE = nodePath.join(ROOT, 'scripts', 'bin', 'prismanage.mjs');

function checkSession(fast) {
  const args = ['agent', 'check', 'session', '--json'];
  if (fast) args.push('--fast');
  const r = spawnSync(process.execPath, [PRISMANAGE, ...args], { encoding: 'utf8', timeout: 15000 });
  try {
    return JSON.parse(r.stdout).results[0];
  } catch {
    return null; // degrade -> null = silencioso
  }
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

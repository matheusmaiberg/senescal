#!/usr/bin/env node
/**
 * stop-guard.mjs — Hook SessionEnd (TG-17, spec agent-comms).
 *
 * Contraparte de saida do session-guard.mjs: quando a sessao ENCERRA
 * (/clear, logout, fechar a janela), remove a entrada desta sessao do registry
 * de personas (`.prismanage/sessions.json`), liberando a persona para o
 * round-robin da proxima sessao.
 *
 * Registrado no evento SessionEnd (nao Stop): Stop dispara a CADA fim de turno
 * e liberaria a persona com a janela ainda aberta — outra sessao roubaria a
 * identidade no meio do trabalho. SessionEnd dispara so no encerramento real.
 * Sessoes mortas sem SessionEnd (crash) sao varridas pelo TTL do registry.
 *
 * Fail-open: qualquer erro -> exit 0 silencioso. Nunca bloqueia o encerramento.
 */

import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

// session_id do Claude Code e um UUID; validar evita injecao no shell:true.
const SESSION_ID_RE = /^[A-Za-z0-9_.-]{8,128}$/;

try {
  const raw = fs.readFileSync(0, 'utf8');
  const input = raw ? JSON.parse(raw) : {};
  const sessionId = String(input.session_id || '');

  if (SESSION_ID_RE.test(sessionId)) {
    spawnSync('prismanage agent sync session remove ' + sessionId + ' --json', {
      shell: true,
      encoding: 'utf8',
      timeout: 10000,
    });
  }
} catch {
  // fail-open: nunca lanca, nunca bloqueia o encerramento.
}

process.exit(0);

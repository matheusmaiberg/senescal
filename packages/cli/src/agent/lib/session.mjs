/**
 * agent/lib/session.mjs — Nonce de posse de worktree.
 *
 * Cada worktree criada por `agent sync start` recebe um UUID (nonce) gravado em
 * duas partes:
 *   1. <worktree>/.agent-owner  — legível pela worktree (não commitado)
 *   2. ~/.prismanage/sessions/<nonce>  — legível pela MESMA máquina/usuário
 *
 * O pre-commit cruza os dois: se o arquivo em ~/.prismanage/sessions/<nonce>
 * não existir, a sessão não é a dona da worktree → commit BLOQUEADO.
 *
 * Resultado: apenas a sessão que chamou `agent sync start` pode commitar nessa
 * worktree. Qualquer outra sessão (ou outra máquina) é barrada.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

function sessionsDir() {
  return join(homedir(), '.prismanage', 'sessions');
}

function sessionPath(nonce) {
  return join(sessionsDir(), nonce);
}

/** Gera um UUID de posse para a worktree. */
export function generateNonce() {
  return randomUUID();
}

/**
 * Registra a posse na máquina atual. Cria ~/.prismanage/sessions/<nonce>.
 * Deve ser chamado pela sessão que criou a worktree (agent sync start).
 */
export function claimSession(nonce) {
  try {
    mkdirSync(sessionsDir(), { recursive: true });
    writeFileSync(sessionPath(nonce), '', 'utf-8');
    return true;
  } catch {
    return false;
  }
}

/**
 * Revoga a posse. Chamado por agent sync finish / agent sync remove.
 * Silencioso se o arquivo não existir.
 */
export function revokeSession(nonce) {
  try {
    const p = sessionPath(nonce);
    if (existsSync(p)) unlinkSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Verifica se esta sessão (máquina/usuário) possui o nonce.
 * Retorna true se o arquivo ~/.prismanage/sessions/<nonce> existe.
 */
export function hasSession(nonce) {
  return existsSync(sessionPath(nonce));
}

/**
 * Lê o nonce de um .agent-owner no path dado.
 * Retorna null se o arquivo não existir ou não tiver nonce.
 */
export function readOwnerNonce(wtPath) {
  try {
    const ownerFile = join(wtPath, '.agent-owner');
    if (!existsSync(ownerFile)) return null;
    const obj = JSON.parse(readFileSync(ownerFile, 'utf-8'));
    return typeof obj.nonce === 'string' ? obj.nonce : null;
  } catch {
    return null;
  }
}

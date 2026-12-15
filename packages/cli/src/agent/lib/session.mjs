/**
 * agent/lib/session.mjs — Nonce de posse de worktree.
 *
 * Cada worktree criada por `agent sync start` recebe um UUID (nonce) gravado em
 * duas partes:
 *   1. <worktree>/.agent-owner  — legível pela worktree (não commitado)
 *   2. ~/.senescal/sessions/<nonce>  — legível pela MESMA máquina/usuário
 *
 * O pre-commit cruza os dois: se o arquivo em ~/.senescal/sessions/<nonce>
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
  return join(homedir(), '.senescal', 'sessions');
}

function sessionPath(nonce) {
  return join(sessionsDir(), nonce);
}

const NONCE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * O nonce é interpolado em path (`join(sessionsDir(), nonce)`) — sem
 * validação, um `.agent-owner` com nonce `../x` faria revoke/claim operar
 * FORA de ~/.senescal/sessions/. Nonces legítimos são sempre UUIDs
 * (generateNonce); qualquer outro formato é inválido.
 */
function isValidNonce(nonce) {
  return typeof nonce === 'string' && NONCE_RE.test(nonce);
}

/** Gera um UUID de posse para a worktree. */
export function generateNonce() {
  return randomUUID();
}

/**
 * Registra a posse na máquina atual. Cria ~/.senescal/sessions/<nonce>.
 * Deve ser chamado pela sessão que criou a worktree (agent sync start).
 */
export function claimSession(nonce) {
  if (!isValidNonce(nonce)) return false;
  try {
    mkdirSync(sessionsDir(), { recursive: true });
    // 'wx': nonce já reivindicado (colisão/retentativa) falha em vez de
    // sobrescrever silenciosamente.
    writeFileSync(sessionPath(nonce), '', { encoding: 'utf-8', flag: 'wx' });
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
  if (!isValidNonce(nonce)) return false;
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
 * Retorna true se o arquivo ~/.senescal/sessions/<nonce> existe.
 */
export function hasSession(nonce) {
  return isValidNonce(nonce) && existsSync(sessionPath(nonce));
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

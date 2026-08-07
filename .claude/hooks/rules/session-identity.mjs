/**
 * rules/session-identity.mjs — Registra identidade da sessão (persona).
 *
 * Roda no SessionStart. Registra a sessão no registry de personas (round-robin
 * sobre agents.personas), injeta a persona no contexto e seta o título da tab
 * do terminal.
 *
 * Também injeta mensagens pendentes do mailbox do spoke (role da persona).
 *
 * Fail-open: se prismanage não está no PATH, avisa 1x (senão vira "hook fantasma").
 */

import fs from 'node:fs';
import path from 'node:path';
import { registerIdentity, isPrismanageAvailable, resolvePersonaFromRegistry } from '../conditions/session-identity.mjs';
import { mainWorktreePath } from '../conditions/git-state.mjs';
import { setTerminalTitle } from '../actions/terminal-title.mjs';
import { hint } from '../actions/hint.mjs';

export const meta = {
  name: 'session-identity',
  events: ['SessionStart'],
  priority: 20,
  outputMode: 'combine',
};

/**
 * Lê o mailbox do spoke e formata as últimas N mensagens.
 * @param {string} spoke — role da persona
 * @returns {string|null} — texto formatado, ou null se vazio
 */
function readMailbox(spoke) {
  if (!spoke) return null;
  const mainPath = mainWorktreePath();
  if (!mainPath) return null;
  const file = path.join(mainPath, '.prismanage', 'agent-comms', `${spoke}-inbox.md`);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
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

  if (messages.length === 0) return null;
  const recent = messages.slice(-5);
  const lines = recent.map((m) => `  • [${m.type}] ${m.from}: ${m.content}`);
  return `📬 [prismanage] Inbox pendente para ${spoke} (${messages.length} mensagem(ns), últimas ${recent.length}):\n${lines.join('\n')}`;
}

export function matches() {
  return true; // sempre roda no SessionStart
}

export function execute(input) {
  // Verifica se prismanage está disponível
  if (!isPrismanageAvailable()) {
    return hint(
      '⚠️ [prismanage] CLI não encontrado no PATH desta máquina — os hooks de ' +
      'sessão (colisão multi-sessão, rehydrate pós /clear) vão rodar mudos até isso ' +
      'ser corrigido.\n→ pnpm add -g prismanage  (ou, a partir do monorepo: cd packages/cli && pnpm link --global)',
      'SessionStart'
    );
  }

  // Read-first: registry consolidado (sem spawn do CLI)
  const cwd = String(input.cwd || '');
  const reg = resolvePersonaFromRegistry(cwd);
  if (reg && reg.personaObj) {
    const p = { ...reg.personaObj, role: reg.role };
    const provider = reg.provider || 'unknown';
    setTerminalTitle(p.name + ' (' + provider + ')');
    let message =
      '🪪 [prismanage] Identidade desta sessão: ' + p.name +
      (p.title ? ' — ' + p.title : '') +
      ' (role ' + p.role + ', provider ' + provider + ').\n' +
      'Assine como ' + p.name + '. Registry: .prismanage/registry/agents.json.\n';
    const inbox = readMailbox(p.role);
    if (inbox) message += inbox + '\n';
    return hint(message, 'SessionStart');
  }

  // Fallback legado (D-04): registra identidade via CLI
  const sessionId = String(input.session_id || '');
  const identity = registerIdentity(sessionId, cwd);

  if (!identity || !identity.persona) {
    return hint(
      '⚠️ [prismanage] Persona desconhecida — sem entrada no registry consolidado ' +
      '(.prismanage/registry/agents.json) nem no legado (.prismanage/sessions.json). ' +
      'Comandos sensíveis (sync done, agent sync finish/merge, gh pr merge) seguem ' +
      'permitidos por fail-open, mas a sessão não tem autoridade verificável.',
      'SessionStart'
    );
  }

  // Identidade OK
  const p = identity.persona;
  const provider = identity.provider || 'unknown';
  setTerminalTitle(p.name + ' (' + provider + ')');

  let message =
    '🪪 [prismanage] Identidade desta sessão: ' + p.name +
    (p.title ? ' — ' + p.title : '') +
    ' (role ' + p.role + ', provider ' + provider + ').\n' +
    'Assine como ' + p.name + '. Registry: .prismanage/sessions.json.\n';

  // Inbox do spoke
  const inbox = readMailbox(p.role);
  if (inbox) message += inbox + '\n';

  return hint(message, 'SessionStart');
}

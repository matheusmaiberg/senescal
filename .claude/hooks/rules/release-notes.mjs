/**
 * rules/release-notes.mjs — Avisa nova versão do senescal no SessionStart (#288).
 *
 * Consome `senescal agent check release-notes --json` (#287); se `stale`,
 * injeta o aviso + a seção do changelog no contexto via additionalContext
 * (actions/hint). Fail-open: comando não resolvido, timeout ou JSON inválido
 * → retorna null (silencioso, nunca bloqueia a sessão).
 *
 * NOTA DE ARQUITETURA: o playbook da #288 foi escrito contra o monolito
 * `hooks/session-guard.mjs`, substituído pela engine modular de hooks
 * (PR #408) — entry-points/run.mjs despacha para rules/*.mjs descobertas
 * automaticamente, sem registro individual no settings.json. Esta rule é o
 * equivalente funcional da checagem prevista naquele arquivo, seguindo o
 * mesmo molde de rules/gh-scopes.mjs.
 */

import { spawnSync } from 'node:child_process';
import { hint } from '../actions/hint.mjs';

export const meta = {
  name: 'release-notes',
  events: ['SessionStart'],
  priority: 10,
  outputMode: 'combine',
};

/**
 * Chama `senescal agent check release-notes --json`.
 * @param {string} [cwd] — cwd do payload de SessionStart (opcional)
 * @returns {object|null} — results[0] do comando, ou null em qualquer degrade
 */
export function checkReleaseNotes(cwd) {
  const opts = { shell: true, encoding: 'utf8', timeout: 15000 };
  if (cwd) opts.cwd = cwd;
  const r = spawnSync('senescal agent check release-notes --json', opts);
  try {
    return JSON.parse(r.stdout).results[0];
  } catch {
    return null;
  }
}

/**
 * Formata o aviso de release nova. Função pura (testável hermeticamente).
 * @param {object|null} res — retorno de checkReleaseNotes
 * @returns {string|null} — mensagem quando stale; null quando nada a imprimir
 */
export function formatReleaseNotes(res) {
  if (!res || !res.stale) return null;
  const lines = (res.details || []).map((d) => '  ' + d).join('\n');
  return (
    `🆕 [senescal] Nova versão disponível: ${res.installed_version} → ${res.current_version}\n` +
    `${lines}\n` +
    `→ rode "senescal setup run claude" para atualizar (agora sobrescreve por padrão — ver #285).`
  );
}

export function matches() {
  // Sempre roda no SessionStart (é uma verificação, não filtro de comando)
  return true;
}

export function execute(input) {
  const message = formatReleaseNotes(checkReleaseNotes(String(input.cwd || '')));
  if (!message) return null;
  return hint(message, 'SessionStart');
}

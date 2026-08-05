/**
 * actions/log.mjs — Append best-effort em arquivo de log.
 *
 * TOTALMENTE isolado da decisão do hook: erro é engolido AQUI (não propaga
 * para o caller), para não transformar um deny em allow acidental via catch
 * de fail-open do engine.
 *
 * Caso de uso principal: log determinístico de git/gh cru
 * (.prismanage/git-gh-cru.log). Formato: 1 linha por observação,
 * `<ts> | <blocked|allowed> | <comando>` (comando achatado: newlines → espaço).
 */

import fs from 'node:fs';
import path from 'node:path';
import { mainWorktreePath } from '../conditions/git-state.mjs';

/**
 * Formata uma linha de log. Pura e total (nunca lança).
 * @param {{ ts: string, blocked: boolean, cmd: string }} fields
 * @returns {string}
 */
export function formatLogLine({ ts, blocked, cmd }) {
  const oneLine = String(cmd ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();
  const status = blocked ? 'blocked' : 'allowed';
  return `${String(ts ?? '')} | ${status} | ${oneLine}\n`;
}

/**
 * Append best-effort de uma linha. Cria o diretório se faltar. QUALQUER erro
 * é engolido — retorna false mas NUNCA lança.
 * @param {string} filePath — caminho absoluto
 * @param {string} line
 * @returns {boolean}
 */
export function appendLog(filePath, line) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, line);
    return true;
  } catch {
    return false;
  }
}

/**
 * Log de observação de git/gh cru: resolve o path ancorado na worktree
 * principal e appenda. Isolado — nunca propaga erro.
 * @param {string} cmd
 * @param {boolean} blocked
 */
export function logCruObservation(cmd, blocked) {
  try {
    const mainPath = mainWorktreePath();
    if (!mainPath) return;
    const filePath = path.join(mainPath, '.prismanage', 'git-gh-cru.log');
    const line = formatLogLine({ ts: new Date().toISOString(), blocked, cmd });
    appendLog(filePath, line);
  } catch {
    // best-effort: log NUNCA quebra nem altera decisão
  }
}

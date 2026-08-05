/**
 * actions/terminal-title.mjs — Seta título da tab do terminal (escape OSC 0).
 *
 * Escreve no stream que for TTY — NUNCA no stdout não-TTY (stdout do hook
 * SessionStart vira contexto do modelo; bytes de escape lá seriam lixo).
 * Fail-open: qualquer erro engolido.
 */

import fs from 'node:fs';

/**
 * Seta o título da tab via escape OSC 0 (ESC ] 0 ; título BEL).
 * @param {string} title
 */
export function setTerminalTitle(title) {
  const seq = '\x1b]0;' + title + '\x07';
  try {
    if (process.stderr.isTTY) process.stderr.write(seq);
    else if (process.stdout.isTTY) process.stdout.write(seq);
    else fs.writeSync(2, seq); // best-effort: stderr mesmo sem TTY
  } catch {
    // fail-open
  }
}

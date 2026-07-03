/**
 * lib/colors.mjs — Cores ANSI condicionais (output determinístico fora de TTY).
 *
 * Regra: cor só quando stdout é um TTY interativo e NO_COLOR não está setado.
 * Pipes (agentes de IA, hooks, CI) recebem texto puro — zero ruído de escape.
 * Isso torna o output plano legível no chat sem precisar de --json.
 */

export const useColor = process.stdout.isTTY === true && !process.env.NO_COLOR;

const paint = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));

export const red    = paint(31);
export const green  = paint(32);
export const yellow = paint(33);
export const blue   = paint(34);
export const gray   = paint(90);

/**
 * lib/colors.mjs — Cores ANSI condicionais (output determinístico fora de TTY).
 *
 * Regra: cor só quando stdout é um TTY interativo e NO_COLOR não está setado.
 * Pipes (agentes de IA, hooks, CI) recebem texto puro — zero ruído de escape.
 * Isso torna o output plano legível no chat sem precisar de --json.
 */

// Seam pura (aditiva, TG-01): resolução TTY/NO_COLOR a partir de inputs
// injetáveis (`noColor` = valor de NO_COLOR, como em `!process.env.NO_COLOR`)
// e factory de paint parametrizada pelo `enabled` — testável sem PTY.
export const resolveUseColor = (input) => {
  const { isTTY, noColor } = input ?? {};
  return isTTY === true && !noColor;
};

export const makePaint = (enabled, code) => (s) =>
  (enabled ? `\x1b[${code}m${s}\x1b[0m` : String(s));

export const makePaints = (enabled) => ({
  red:    makePaint(enabled, 31),
  green:  makePaint(enabled, 32),
  yellow: makePaint(enabled, 33),
  blue:   makePaint(enabled, 34),
  gray:   makePaint(enabled, 90),
});

export const useColor = resolveUseColor({
  isTTY: process.stdout.isTTY,
  noColor: process.env.NO_COLOR,
});

const paint = (code) => makePaint(useColor, code);

export const red    = paint(31);
export const green  = paint(32);
export const yellow = paint(33);
export const blue   = paint(34);
export const gray   = paint(90);

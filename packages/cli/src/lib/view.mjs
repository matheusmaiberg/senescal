/**
 * lib/view.mjs — Camada de tom semântico (VIEW-001/TG-01) sobre lib/colors.mjs.
 *
 * Intenções: consumidores pedem o significado, não a cor crua —
 * danger (erro/falha), warn (atenção), ok (sucesso), muted (secundário/debug)
 * e accent (destaque/info) delegam aos paints de colors.mjs (red/yellow/green/
 * gray/blue), fonte única da regra TTY/NO_COLOR. TG-02..04 adicionarão os
 * componentes table/group/tree/badges/kv/progress sobre estes tons; aqui,
 * nenhum componente e nenhum ANSI hardcoded.
 */

import { blue, gray, green, makePaints, red, useColor, yellow } from './colors.mjs';

/**
 * Factory de tons parametrizada pelo `enabled` (seam de colors.mjs):
 * `makeTone(resolveUseColor({ isTTY, noColor }))` exercita cada ramo da
 * regra sem PTY; o padrão usa o `useColor` de import-time.
 */
export const makeTone = (enabled = useColor) => {
  const paints = makePaints(enabled);
  return {
    danger: paints.red,
    warn:   paints.yellow,
    ok:     paints.green,
    muted:  paints.gray,
    accent: paints.blue,
  };
};

export const tone = {
  danger: red,
  warn:   yellow,
  ok:     green,
  muted:  gray,
  accent: blue,
};

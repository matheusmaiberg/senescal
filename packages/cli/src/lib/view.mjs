/**
 * lib/view.mjs — Camada de tom semântico (VIEW-001/TG-01) sobre lib/colors.mjs.
 *
 * Intenções: consumidores pedem o significado, não a cor crua —
 * danger (erro/falha), warn (atenção), ok (sucesso), muted (secundário/debug)
 * e accent (destaque/info) delegam aos paints de colors.mjs (red/yellow/green/
 * gray/blue), fonte única da regra TTY/NO_COLOR. TG-02 adiciona o componente
 * table() (texto puro, sem pintar); TG-03..04 adicionarão group/tree/badges/
 * kv/progress. Nenhum ANSI hardcoded neste módulo além dos paints de colors.mjs.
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

/**
 * table(cols, rows, opts) — componente de tabela em texto puro (VIEW-004/TG-02).
 *
 * Contrato: retorno sempre string[], com exatamente 1 linha por row (mais a
 * linha de título, salvo `header:false`). `'\n'`/`'\r'` em qualquer célula ou
 * título viram espaço, para o contrato 1-linha-por-row valer sempre.
 *
 * - cols: Array<string | { key, title?, align? }>; string vira key+title,
 *   `title` ausente usa o key, `align` default 'left'. Alinhamento pela
 *   largura máxima de cada coluna (título, se o header estiver ligado, e
 *   todas as células), medida com `.length`.
 * - rows: Array<object>; célula = row[key], `null`/`undefined` → '', demais
 *   valores via String(v).
 * - opts: `{ width?, separator?, header? }` — width default
 *   `process.stdout.columns ?? 80`; separator default dois espaços; header
 *   default true (`header !== false` mostra o título).
 * - Truncamento: se larguras + separadores excederem width, encolhe
 *   iterativamente a coluna mais larga (empate → a mais à esquerda) até caber
 *   ou todas atingirem o mínimo 1. Célula maior que a coluna final em largura
 *   `w`: `w === 1` → primeiro caractere; senão `slice(0, w-1) + '…'`. O
 *   mínimo 1 prevalece: se nem colunas mínimas + separadores couberem em
 *   width, a linha pode exceder width.
 * - Alinhamento: left pad à direita, right pad à esquerda, center pad dos
 *   dois lados com o excesso ímpar à direita. Toda linha sai com trimEnd.
 * - Bordas: cols [] → []; rows [] → só o header ([] se `header:false`).
 * - Decisões tolerantes (não lança por opt inválida): align fora de
 *   'left'|'right'|'center' cai para 'left'; width não-numérico, não-finito
 *   ou <= 0 cai para o default (width fracionário é truncado via Math.floor).
 *
 * Limitação conhecida (ANSI-free por desenho): o componente nunca pinta —
 * quem quiser cor pinta a célula antes/depois (badges/tone são TG-04). A
 * largura é medida sobre o texto já recebido, então célula já pintada conta
 * os escapes ANSI como caracteres; o uso esperado é texto puro.
 */

const cellText = (value) => {
  if (value == null) return '';
  return String(value).replace(/[\r\n]/g, ' ');
};

const normalizeColumn = (col) => {
  if (typeof col === 'string') return { key: col, title: cellText(col), align: 'left' };
  const column = col ?? {};
  const key = column.key == null ? '' : String(column.key);
  return {
    key,
    title: cellText(column.title ?? key),
    align: column.align === 'right' || column.align === 'center' ? column.align : 'left',
  };
};

const resolveWidth = (width) => {
  const columns = process.stdout.columns;
  const fallback =
    typeof columns === 'number' && Number.isFinite(columns) && columns > 0
      ? Math.floor(columns)
      : 80;
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) return fallback;
  return Math.floor(width);
};

const truncateCell = (text, width) => {
  if (text.length <= width) return text;
  if (width <= 0) return '';
  if (width === 1) return text.slice(0, 1);
  return `${text.slice(0, width - 1)}…`;
};

const padCell = (text, width, align) => {
  const truncated = truncateCell(text, width);
  const diff = width - truncated.length;
  if (diff <= 0) return truncated;
  if (align === 'right') return ' '.repeat(diff) + truncated;
  if (align === 'center') {
    const left = Math.floor(diff / 2);
    return ' '.repeat(left) + truncated + ' '.repeat(diff - left);
  }
  return truncated + ' '.repeat(diff);
};

export function table(cols, rows, opts = {}) {
  const columns = (Array.isArray(cols) ? cols : []).map(normalizeColumn);
  if (columns.length === 0) return [];

  const options = opts ?? {};
  const showHeader = options.header !== false;
  const separator = typeof options.separator === 'string' ? options.separator : '  ';
  const targetWidth = resolveWidth(options.width);

  const body = (Array.isArray(rows) ? rows : []).map((row) =>
    columns.map((col) => cellText(row == null ? undefined : row[col.key])),
  );
  const titles = columns.map((col) => col.title);

  const widths = columns.map((col, index) => {
    let width = showHeader ? titles[index].length : 0;
    for (const cells of body) width = Math.max(width, cells[index].length);
    return width;
  });
  const totalWidth = () =>
    widths.reduce((sum, width) => sum + width, 0) + separator.length * (columns.length - 1);

  while (totalWidth() > targetWidth) {
    let widestIndex = -1;
    for (let i = 0; i < widths.length; i += 1) {
      if (widths[i] > 1 && (widestIndex === -1 || widths[i] > widths[widestIndex])) {
        widestIndex = i;
      }
    }
    if (widestIndex === -1) break;
    widths[widestIndex] -= 1;
  }

  const formatLine = (cells) =>
    cells.map((text, index) => padCell(text, widths[index], columns[index].align))
      .join(separator)
      .trimEnd();

  return [...(showHeader ? [formatLine(titles)] : []), ...body.map(formatLine)];
}

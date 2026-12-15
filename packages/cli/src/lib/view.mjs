/**
 * lib/view.mjs — Camada de tom semântico (VIEW-001/TG-01) sobre lib/colors.mjs.
 *
 * Intenções: consumidores pedem o significado, não a cor crua —
 * danger (erro/falha), warn (atenção), ok (sucesso), muted (secundário/debug)
 * e accent (destaque/info) delegam aos paints de colors.mjs (red/yellow/green/
 * gray/blue), fonte única da regra TTY/NO_COLOR. TG-02 adiciona o componente
 * table() (texto puro, sem pintar); TG-03 adiciona os componentes group()/tree()
 * (texto puro); TG-04 adiciona badges()/kv()/progress(). Nenhum ANSI hardcoded
 * neste módulo além dos paints de colors.mjs.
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

/**
 * group(items, keyFn, opts) — seções rotuladas por grupo (VIEW-005/TG-03).
 *
 * Contrato: retorno sempre string[] (texto puro, ANSI-free — cor de rótulo,
 * se um dia houver, é `tone` chamado pelo consumidor).
 *
 * - keyFn: função `(item) => chave` OU string com o nome da propriedade do
 *   item (`item[keyFn]`). A chave é normalizada com `String(key ?? '')`:
 *   `null`/`undefined` viram `''` (e colapsam no mesmo grupo sem chave);
 *   números colapsam com sua forma string (`1` ≡ `'1'`).
 * - Agrupa preservando a ordem de primeira aparição de cada chave (grupos) e
 *   a ordem original dos itens dentro de cada grupo. Não-array → [].
 * - Saída por grupo: linha do rótulo `title(key)`, seguida de cada item com
 *   indentação de 2 espaços (`'  ' + format(item)`); resultados de
 *   `format`/`title` passam por String(). Grupos separados por uma linha em
 *   branco `''` — nunca antes do primeiro nem depois do último.
 * - Chave vazia (decisão travada em teste): o rótulo é `''` e a linha é
 *   MANTIDA, como a de qualquer grupo — um grupo '' aparece como uma linha
 *   vazia seguida dos itens indentados (não suprimimos a linha).
 * - opts: `{ format?, title? }` —
 *   - `format` default: item string → ele mesmo; senão
 *     `item.label ?? item.name ?? item.title ?? JSON.stringify(item)`
 *     (fallback pragmático: `null`/`undefined` → '', demais sem
 *     label/name/title viajam como JSON).
 *   - `title` default: a própria chave (já string).
 */
const defaultGroupFormat = (item) => {
  if (item == null) return '';
  if (typeof item === 'string') return item;
  const picked = item?.label ?? item?.name ?? item?.title;
  if (picked != null) return String(picked);
  const json = JSON.stringify(item);
  return json ?? (item == null ? '' : String(item));
};

const groupKeyOf = (item, keyFn) => {
  const raw = typeof keyFn === 'function' ? keyFn(item) : item?.[keyFn];
  return String(raw ?? '');
};

export function group(items, keyFn, opts = {}) {
  const options = opts ?? {};
  const format = typeof options.format === 'function' ? options.format : defaultGroupFormat;
  const title = typeof options.title === 'function' ? options.title : (key) => key;

  const groups = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const key = groupKeyOf(item, keyFn);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const lines = [];
  let first = true;
  for (const [key, groupItems] of groups) {
    if (!first) lines.push('');
    first = false;
    lines.push(String(title(key)));
    for (const item of groupItems) lines.push(`  ${String(format(item))}`);
  }
  return lines;
}

/**
 * tree(nodes, opts) — hierarquia em árvore (VIEW-006/TG-03).
 *
 * Contrato: retorno sempre string[] (texto puro, ANSI-free; os conectores
 * são glifos Unicode, não cor).
 *
 * - nodes: Array<{ label, children? } | string> — string é folha com esse
 *   label, equivalente a `{ label: string }`. `children` vazio/ausente =
 *   folha; `children` não-array é ignorado. Não-array/`[]` → [].
 * - Modo conectores (default em TTY): cada nó — raízes inclusive, pois são
 *   irmãos entre si — sai como `prefixo + '├─ ' + label`, ou `'└─ '` se for
 *   o último irmão; os filhos herdam o prefixo acrescido de `'│   '` (irmão
 *   não-final continua) ou `'    '` (irmão final, sem continuação vertical):
 *   4 colunas por nível.
 * - Modo indentação (default em pipe): sem nenhum glifo `├└│─` — cada nível
 *   adiciona 2 espaços e último/não-último irmãos têm a mesma forma (só a
 *   profundidade distingue).
 * - opts: `{ connectors? }` — default é o `useColor` resolvido no import de
 *   colors.mjs (nada de reavaliar `process.stdout.isTTY` aqui); `true`/
 *   `false` forçam o modo (seam p/ testabilidade sem PTY e p/ chamadores
 *   explícitos). É o mesmo default que decide a cor, então TTY com
 *   NO_COLOR cai no modo indentação.
 */
const treeLabelOf = (node) =>
  typeof node === 'string' ? node : String(node?.label ?? '');

const treeChildrenOf = (node) =>
  node != null && typeof node === 'object' && Array.isArray(node.children) ? node.children : [];

export function tree(nodes, opts = {}) {
  const options = opts ?? {};
  const connectors = options.connectors ?? useColor;
  const list = Array.isArray(nodes) ? nodes : [];

  const lines = [];
  const walkIndented = (items, depth) => {
    for (const node of items) {
      lines.push('  '.repeat(depth) + treeLabelOf(node));
      walkIndented(treeChildrenOf(node), depth + 1);
    }
  };
  const walkConnected = (items, prefix) => {
    items.forEach((node, index) => {
      const last = index === items.length - 1;
      lines.push(`${prefix}${last ? '└─ ' : '├─ '}${treeLabelOf(node)}`);
      walkConnected(treeChildrenOf(node), prefix + (last ? '    ' : '│   '));
    });
  };

  if (connectors) walkConnected(list, '');
  else walkIndented(list, 0);
  return lines;
}

/**
 * badges(items, opts) — selos [label] numa linha só (VIEW-007/TG-04).
 *
 * Contrato: retorno sempre string[] com no máximo 1 linha (1 linha única =
 * junção dos selos) — `items` vazio (ou não-array) → [] (nenhuma linha, não
 * `['']`).
 *
 * - items: Array<string | { label, tone? }>. String é selo sem tom; objeto
 *   sem `tone` (ou com tom inválido) também sai sem cor. `label` não-string
 *   vira `String(label ?? '')` (item não-string/não-objeto usa '' como label).
 * - Com `tone` válido (um dos 5 nomes de `tone`), o `[label]` inteiro é
 *   pintado por `tone[toneName]` — a cor é delegada ao `tone` exportado, sem
 *   reavaliar TTY aqui (em pipe os paints já devolvem cru). Tom desconhecido
 *   é tolerante: sem cor, sem lançar (inclusive nomes do protótipo, como
 *   'constructor'/'toString', que não são tons próprios de `tone`).
 * - opts: `{ separator? }` — default um espaço; não-string cai no default.
 */
const badgeLabelOf = (item) =>
  typeof item === 'string' ? item : String(item?.label ?? '');

const badgePaintOf = (item) => {
  if (item == null || typeof item !== 'object') return null;
  const name = item.tone;
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(tone, name)
    ? tone[name]
    : null;
};

export function badges(items, opts = {}) {
  const options = opts ?? {};
  const separator = typeof options.separator === 'string' ? options.separator : ' ';
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  return [
    list
      .map((item) => {
        const text = `[${badgeLabelOf(item)}]`;
        const paint = badgePaintOf(item);
        return paint ? paint(text) : text;
      })
      .join(separator),
  ];
}

/**
 * kv(entries, opts) — pares chave-valor alinhados (VIEW-007/TG-04).
 *
 * Contrato: retorno sempre string[] (texto puro), 1 linha por entrada —
 * formato `${chave.padEnd(max)}${separator}${valor}`, com `max` = maior
 * comprimento de chave (após saneamento). `entries` vazio ([]/{}) → [].
 *
 * - entries: Array<[chave, valor]> ou Record (ordem de `Object.entries`).
 *   Não-array/não-objeto → []. Par malformado (não-array) entra como
 *   chave/valor vazios.
 * - opts: `{ separator? }` — default `': '`; não-string cai no default. A
 *   linha mantém o separator mesmo com valor vazio (ex. `'k: '`).
 * - Valor: `null`/`undefined` → `''`, demais `String(v)`; `'\n'`/`'\r'` na
 *   chave ou no valor viram espaço (contrato 1-linha, via `cellText`).
 */
export function kv(entries, opts = {}) {
  const options = opts ?? {};
  const separator = typeof options.separator === 'string' ? options.separator : ': ';

  let pairs;
  if (Array.isArray(entries)) pairs = entries;
  else if (entries != null && typeof entries === 'object') pairs = Object.entries(entries);
  else return [];
  if (pairs.length === 0) return [];

  const normalized = pairs.map((pair) => ({
    key: cellText(Array.isArray(pair) ? pair[0] : undefined),
    value: cellText(Array.isArray(pair) ? pair[1] : undefined),
  }));
  const max = normalized.reduce((widest, { key }) => Math.max(widest, key.length), 0);
  return normalized.map(({ key, value }) => `${key.padEnd(max)}${separator}${value}`);
}

/**
 * progress(done, total, opts) — progresso `x% (c/t)`, barra só em TTY
 * (VIEW-007/TG-04).
 *
 * Contrato: retorno sempre string[] com exatamente 1 linha.
 *
 * - Normalização: `total = max(0, floor(total))` e `done` idem, com
 *   não-número/NaN (e não-finito, tolerante) → 0; `done` é ainda clampado a
 *   `[0, total]`. `pct = total > 0 ? Math.round(done/total*100) : 0`.
 * - Pipe / `bar:false` → `` `${pct}% (${done}/${total})` ``.
 * - TTY / `bar:true` → barra + o mesmo sufixo:
 *   `` `${'█'.repeat(filled)}${'░'.repeat(barWidth-filled)} ${pct}% (${done}/${total})` ``
 *   com `filled = Math.round(pct/100 * barWidth)`. A barra é texto puro
 *   (sem cor — cor, se um dia houver, é decisão do chamador via `tone`).
 * - opts: `{ bar?, barWidth? }` —
 *   - `bar` default: o `useColor` de import-time de colors.mjs (nada de
 *     reavaliar `process.stdout.isTTY` aqui; molde do `connectors` do tree,
 *     então TTY com NO_COLOR cai no modo pipe); `true`/`false` forçam o modo.
 *   - `barWidth` default 20; inválido (não-número, NaN/não-finito, ≤ 0 — ou
 *     fracionário < 1, que o floor levaria a 0) → 20; fracionário → floor.
 */
const normalizeCount = (value) =>
  typeof value !== 'number' || !Number.isFinite(value) ? 0 : Math.max(0, Math.floor(value));

const resolveBarWidth = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 20;
  const width = Math.floor(value);
  return width < 1 ? 20 : width;
};

export function progress(done, total, opts = {}) {
  const options = opts ?? {};
  const normalizedTotal = normalizeCount(total);
  const normalizedDone = Math.min(normalizeCount(done), normalizedTotal);
  const pct = normalizedTotal > 0 ? Math.round((normalizedDone / normalizedTotal) * 100) : 0;
  const suffix = `${pct}% (${normalizedDone}/${normalizedTotal})`;

  const bar = options.bar ?? useColor;
  if (!bar) return [suffix];

  const barWidth = resolveBarWidth(options.barWidth);
  const filled = Math.round((pct / 100) * barWidth);
  return [`${'█'.repeat(filled)}${'░'.repeat(barWidth - filled)} ${suffix}`];
}

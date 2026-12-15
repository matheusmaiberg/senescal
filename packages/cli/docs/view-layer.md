# View layer — contrato do kit `#lib/view` e guia de migração

> Kit de apresentação em `packages/cli/src/lib/view.mjs` (com o seam de cor em
> `packages/cli/src/lib/colors.mjs`): componentes **puros** que retornam
> `string[]` para compor o `details` do resultado do plugin, no lugar de
> concatenar strings e pintar ANSI à mão em cada plugin. Este documento é o
> contrato de consumo/migração; a fonte da verdade é o código — cada
> componente tem JSDoc de contrato em `view.mjs` e suítes em
> `packages/cli/test/view-*.test.mjs`. Se este texto e o código divergirem,
> prevalece o código (e este arquivo deve ser corrigido).

## 1. Visão geral

| Peça | Onde | Papel |
|---|---|---|
| `tone`, `table`, `group`, `tree`, `badges`, `kv`, `progress` | `src/lib/view.mjs` | API de consumo — componentes puros: `table/group/tree/badges/kv/progress` retornam `string[]`; `tone` retorna funções `(s) => string` |
| `makeTone(enabled?)` | `src/lib/view.mjs` | Factory de tons parametrizada — **seam de teste**, não API de consumo |
| `resolveUseColor({ isTTY, noColor })`, `makePaint(s)` | `src/lib/colors.mjs` | Seam pura da regra TTY/`NO_COLOR` — testável sem PTY; não é API de consumo (teste/composição interna) |
| `useColor`, paints `red/green/yellow/blue/gray` | `src/lib/colors.mjs` | Regra resolvida **no import**; fonte única da cor |

O que o kit **não é** (Fase 1):

- **Sem renderer central e sem descritor declarativo `view`** — isso é a
  Fase 2 (ver `docs/especificacoes/view-layer/prd.md` §2/§7). Hoje o plugin
  chama os componentes e entrega `string[]` prontas em `details`.
- **Sem cor nova** — os tons delegam aos paints de `colors.mjs`
  (`danger→red`, `warn→yellow`, `ok→green`, `muted→gray`, `accent→blue`);
  nenhum ANSI é hardcoded em `view.mjs` além dos paints.
- **Sem JSON próprio** — `--json` não passa pelo kit (ver §2); dado
  estruturado continua sendo campo do retorno do plugin, não `details`.

## 2. Determinismo (TTY / pipe / `NO_COLOR` / `--json`)

A regra-cor é única e resolvida uma vez, no import de `colors.mjs`:
`useColor = resolveUseColor({ isTTY: process.stdout.isTTY, noColor: process.env.NO_COLOR })`,
onde `resolveUseColor` é `isTTY === true && !noColor` (qualquer valor
truthy de `NO_COLOR` desliga — inclusive `"0"`; string vazia não desliga).
`tone`, o default de `tree` (`connectors`) e o default de `progress` (`bar`)
deriva **desse** `useColor` — nenhum componente reavalia
`process.stdout.isTTY`, então mudar env/TTY depois do import não vira a
chave; para forçar um modo, passe a opção (seam de teste/chamador explícito).

| Cenário | Cor (`tone`/`badges`) | `tree` | `progress` | Log/`details` |
|---|---|---|---|---|
| TTY interativo, sem `NO_COLOR` | ANSI ligado | conectores `├─ └─ │` | barra `█░` + sufixo | render humano no terminal |
| TTY com `NO_COLOR` setado | texto puro | indentação (2 espaços/nível) | só sufixo `x% (c/t)` | idem |
| Pipe (não-TTY: agente, hook, CI) | texto puro, zero escape | indentação, sem glifos `├└│─` | só sufixo | idem |
| `--json` | — (não interfere na regra acima) | — | — | ver abaixo |

`--json` (conferido em `src/_engine/context.mjs`, `runner.mjs` e
`bin/senescal.mjs`):

- `buildContext` suprime o **logger** do plugin (`makeLogger(jsonMode || flags.json)`):
  nenhum `log.info/warn/...` vaza para o stdout do JSON.
- O bin serializa o **resultado inteiro** (`JSON.stringify(result)`), que
  inclui `details` — os builders continuam gerando `details` em modo JSON;
  o que é ignorado é só o *render humano* do terminal (bullets, cores de
  status), não o dado.
- Consequência prática: `details` **não é API de dados**. Se um consumidor
  de `--json` precisa do dado estruturado, exponha-o como campo extra do
  retorno do plugin (o runner preserva campos extras em `results[]`);
  `details` é apresentação e pode mudar de layout sem aviso.

## 3. Contrato por componente

Os componentes (`table`/`group`/`tree`/`badges`/`kv`/`progress`) retornam
`string[]`; `tone`/`makeTone` retornam o objeto com as 5 funções
`(s) => string`. Todos são tolerantes a entrada inválida (não lançam
por opt de formato inválida: caem para o default). Assinaturas e defaults
conferidos contra `src/lib/view.mjs` na data deste documento.

### `tone` / `makeTone` — tom semântico

- `tone = { danger, warn, ok, muted, accent }`, cada um `(s) => string`:
  `danger→red`, `warn→yellow`, `ok→green`, `muted→gray`, `accent→blue`
  (paints de `colors.mjs`, gated pelo `useColor` de import-time). Aplicar
  sobre o texto já montado; em pipe devolve a string crua.
- `makeTone(enabled = useColor)` devolve o mesmo objeto com paints do
  `enabled` dado. É a seam de teste (`makeTone(resolveUseColor({ isTTY: true }))`
  exercita o ramo colorido sem PTY) — não é API de consumo; plugins usam
  o `tone` exportado.

### `table(cols, rows, opts = {})` — colunas alinhadas (texto puro)

- Retorno: 1 linha por row + a linha de título, salvo `header:false`.
  `'\n'`/`'\r'` em célula ou título viram espaço (contrato 1-linha-por-row).
- `cols`: `Array<string | { key, title?, align? }>` — string vira key+title;
  `title` ausente usa o `key`; `align` default `'left'`
  (`'right'|'center'`; qualquer outro valor cai para `'left'`).
- `rows`: `Array<object>`; célula = `row[key]`, `null`/`undefined → ''`,
  demais via `String(v)`. Não-array é tratado como `[]`.
- `opts`: `{ width?, separator?, header? }` — `width` default
  `process.stdout.columns` válido (número finito > 0) senão `80`
  (fracionário → `Math.floor`; não-numérico/não-finito/`<= 0` → default);
  `separator` default dois espaços (não-string → default);
  `header` default ligado (só `header === false` esconde o título).
- Largura de cada coluna = máximo entre título (se o header está ligado) e
  células, medido com `.length`. Se larguras + separadores excederem
  `width`, encolhe iterativamente a coluna mais larga (empate → a mais à
  esquerda) até caber ou todas atingirem o mínimo 1; célula maior que a
  coluna final `w`: `w === 1` → primeiro caractere, senão
  `slice(0, w-1) + '…'`. O mínimo 1 prevalece: se nem as colunas mínimas
  couberem em `width`, a linha pode exceder `width`.
- Alinhamento: `left` pad à direita, `right` pad à esquerda, `center` pad
  dos dois lados (excesso ímpar à direita). Toda linha sai com `trimEnd`.
- Bordas: `cols [] → []`; `rows [] →` só o header (`[]` se `header:false`).
- **Limitação**: o componente nunca pinta e mede com `.length` sobre o
  texto recebido — célula já pintada conta escapes ANSI como caracteres
  (ver §5). Uso esperado: texto puro.

### `group(items, keyFn, opts = {})` — seções rotuladas (2 níveis)

- `keyFn`: função `(item) => chave` **ou** string com nome da propriedade
  (`item[keyFn]`). A chave é normalizada com `String(key ?? '')`:
  `null`/`undefined` colapsam no grupo `''`; `1` ≡ `'1'`.
- Agrupa preservando a ordem de primeira aparição de cada chave e a ordem
  original dos itens dentro do grupo. Não-array → `[]`.
- Saída por grupo: linha do rótulo `title(key)`, depois cada item como
  `'  ' + format(item)`; resultados de `format`/`title` passam por
  `String()`. Grupos separados por uma linha em branco `''` — nunca antes
  do primeiro nem depois do último.
- Chave vazia: o rótulo é `''` e a linha é **mantida** (grupo `''` aparece
  como linha vazia seguida dos itens indentados) — decisão travada em teste.
- `opts`: `{ format?, title? }` — `format` default: item string → ele
  mesmo; senão `item.label ?? item.name ?? item.title ?? JSON.stringify(item)`
  (`null`/`undefined` → `''`); `title` default: a própria chave.
  Não-função em qualquer um dos dois cai para o default.

### `tree(nodes, opts = {})` — hierarquia

- `nodes`: `Array<{ label, children? } | string>` — string é folha com
  esse label. `children` vazio/ausente = folha; não-array é ignorado.
  Não-array/`[]` → `[]`.
- Modo conectores (**default**): cada nó sai como
  `prefixo + '├─ ' + label` (ou `'└─ '` se último irmão); filhos herdam
  `'│   '` ou `'    '` conforme o irmão ser ou não final — 4 colunas/nível.
  Raízes inclusive são irmãs entre si.
- Modo indentação (**default em pipe**): nenhum glifo `├└│─`; cada nível
  adiciona 2 espaços e último/não-último irmãos têm a mesma forma.
- `opts`: `{ connectors? }` — default é o `useColor` do import (nada de
  reavaliar `isTTY`); `true`/`false` forçam o modo. Como o default é o
  mesmo que decide a cor, TTY com `NO_COLOR` cai no modo indentação.
- Retorno sempre `string[]`; conectores são glifos Unicode, não cor
  (ANSI-free — cor de rótulo, se houver, é `tone` aplicado pelo chamador
  antes, no `label`).

### `badges(items, opts = {})` — selos `[label]` numa linha

- Retorno: no máximo 1 linha. `items` vazio ou não-array → `[]`
  (nenhuma linha, não `['']`).
- `items`: `Array<string | { label, tone? }>` — string é selo sem tom;
  objeto sem `tone` (ou com tom inválido) também sai sem cor. `label`
  não-string vira `String(label ?? '')`; item não-string/não-objeto usa
  `''` como label (ex.: `[42]` → `['[]']`).
- Com `tone` válido (um dos 5 nomes de `tone`), o `[label]` **inteiro** é
  pintado por `tone[toneName]` — delegado ao `tone` exportado, sem
  reavaliar TTY (em pipe sai cru). Tom desconhecido é tolerante: sem cor,
  sem lançar — inclusive nomes do protótipo (`'constructor'`, `'toString'`),
  que não são tons próprios.
- `opts`: `{ separator? }` — default um espaço; não-string → default.

### `kv(entries, opts = {})` — chave-valor alinhado

- Retorno: 1 linha por entrada, formato `` `${chave.padEnd(max)}${separator}${valor}` ``
  com `max` = maior comprimento de chave (após saneamento). `[]`/`{}` → `[]`.
- `entries`: `Array<[chave, valor]>` ou `Record` (ordem de `Object.entries`).
  Não-array/não-objeto → `[]`. Par malformado (não-array) entra como
  chave/valor vazios.
- `opts`: `{ separator? }` — default `': '`; não-string → default. A linha
  mantém o separator mesmo com valor vazio (ex. `'k: '`) — não há `trimEnd`.
- Valor: `null`/`undefined → ''`, demais `String(v)`; `'\n'`/`'\r'` na
  chave ou no valor viram espaço (contrato 1-linha).

### `progress(done, total, opts = {})` — `x% (c/t)`, barra só em TTY

- Retorno: sempre exatamente 1 linha.
- Normalização: `total` e `done` via `max(0, floor(v))`, com
  não-número/`NaN`/não-finito tolerante → `0`; `done` clampado a
  `[0, total]`; `pct = total > 0 ? Math.round(done/total*100) : 0`.
- Pipe / `bar:false` → `` `${pct}% (${done}/${total})` ``.
  TTY / `bar:true` → barra + o mesmo sufixo:
  `` `${'█'.repeat(filled)}${'░'.repeat(barWidth-filled)} ${pct}% (${done}/${total})` ``
  com `filled = Math.round(pct/100 * barWidth)`. A barra é texto puro
  (sem cor — cor, se um dia houver, é decisão do chamador via `tone`).
- `opts`: `{ bar?, barWidth? }` — `bar` default: o `useColor` do import
  (molde do `connectors` do `tree`; TTY com `NO_COLOR` cai no modo pipe);
  `true`/`false` forçam. `barWidth` default `20`; inválido (não-número,
  `NaN`/não-finito, `<= 0`, ou fracionário `< 1`) → `20`; fracionário → floor.

## 4. Guia de migração

Passos para migrar um plugin (a receita dos dois pilotos):

1. **Extrair um builder puro exportado** — `buildXLines(dados, opts)` sem IO,
   sem `log`, sem `console.*`: recebe os dados já buscados e devolve
   `string[]`. O `run()` fica só com busca/validação e monta
   `{ ok, message, details: buildXLines(...), ...dadosEstruturados }`.
2. **Mapear dados → linhas dos componentes antes de compor** — objetos de
   linha para `table`, nós `{label, children}` para `tree`, pares para `kv`.
   Rótulos curtos e de 1 linha: `table`/`kv` saneiam `\n`/`\r`, mas
   `badges`/`tree`/`group` **não** (ver §5) — sanitize na origem se o dado
   puder trazer quebra de linha.
3. **Compor com o componente certo**:
   - colunas alinhadas → `table`; selos inline → `badges`; chave-valor → `kv`;
     percentual → `progress`;
   - seções planas de 2 níveis (chave → itens) → `group`;
   - hierarquia com 3+ níveis ou filhos de filhos → `tree`.
4. **Manter o dado fora da view** — campo estruturado no retorno para
   `--json`; `details` (a view) nunca é a única representação do dado se
   alguém for parsear a saída (lição do §2).
5. **Travar o snapshot em pipe** — teste do builder comparando `string[]`
   exato, forçando o modo pipe pelas seams: `tree(..., { connectors: false })`,
   `progress(..., { bar: false })` e, para cor, builders que aceitam
   injeção devem compor com `makeTone(false)` em vez do `tone` de
   import-time. Em pipe os componentes já saem crus por construção; o
   snapshot trava regressão de **layout**, não de ANSI.
6. **Não pintar célula de `table`** — monte badges/tons fora da tabela ou
   aceite o desalinhamento TTY descrito em §5.

### Piloto 1 — `github check milestones` (TG-05)

Antes (`buildMilestoneLines`, desenho inline, 1 string por milestone):

```js
const pct = total > 0 ? Math.round((closed / total) * 100) : 0;
const progress = total > 0 ? `${pct}% (${closed}/${total})` : 'sem issues';
const isActive = active && active.number === m.number;
const activeTag = isActive ? ' [ATIVO]' : '';
const stateTag = m.state === 'closed' ? ' [fechado]' : '';
const due = m.due_on ? ` · due ${m.due_on.split('T')[0]}` : '';
lines.push(`#${m.number}${activeTag}${stateTag} ${m.title}${due} — ${progress}`);
// verbose: description indentada (4 espaços) sob cada milestone; vazia → "(sem descrição)"
```

Depois (`src/github/check/milestones.mjs`, `buildMilestoneLines`):

```js
const markers = [];
if (active && active.number === m.number) markers.push({ label: 'ATIVO', tone: 'ok' });
if (m.state === 'closed') markers.push({ label: 'fechado', tone: 'muted' });
const badgeText = markers.length > 0 ? badges(markers)[0] : '';
const id = badgeText ? `#${m.number} ${badgeText}` : `#${m.number}`;
return {
  id,
  titulo: `${m.title}${due}`,
  progresso: total > 0 ? progress(closed, total)[0] : 'sem issues',
};
// table([{ key: 'id', title: '#' }, { key: 'titulo', title: 'Milestone' },
//        { key: 'progresso', title: 'Progresso', align: 'right' }], rows)
// verbose intercala a description (4 espaços) sob a linha de cada milestone
```

Nota fiel: o layout **mudou** em relação ao legado — ganhou header
(`#` / `Milestone` / `Progresso`) e alinhamento em colunas (antes era uma
linha corrida por milestone); os dados e o conteúdo de cada campo são os
mesmos. Em TTY, `progress()` põe a barra dentro da célula (coluna mais
larga) e os selos pintados contam como caracteres na medição da `table`
(§5) — em pipe, o snapshot é exato.

### Piloto 2 — `senescal list` (TG-06)

Antes (`printList`, loop manual com ANSI hardcoded por TTY):

```js
const tty = process.stdout.isTTY;
const RESET = tty ? '\x1b[0m' : '', BOLD = tty ? '\x1b[1m' : '';
const CYAN = tty ? '\x1b[36m' : '', YELLOW = tty ? '\x1b[33m' : '', GRAY = tty ? '\x1b[90m' : '';
console.log(`${BOLD}Plugins (${sorted.length}):${RESET}`);
let currentDomain = null;
for (const cmd of sorted) {
  if (cmd.domain !== currentDomain) { currentDomain = cmd.domain; console.log(`${CYAN}${cmd.domain}/${RESET}`); }
  const desc = cmd.description ? ` ${GRAY}— ${cmd.description}${RESET}` : '';
  const errTag = cmd.load_error ? ` ${YELLOW}[load_error]${RESET}` : '';
  console.log(`  ${cmd.action}/${cmd.subcommand}${desc}${errTag}`);
  // verbose && load_error: mensagem em cinza, indentada
}
```

Depois (`src/_engine/list.mjs`, `buildListLines` puro + `tree()`):

```js
export function buildListLines(commands, { verbose = false } = {}) {
  if (!Array.isArray(commands) || commands.length === 0) return [];
  const sorted = [...commands].sort(/* (domain, action, subcommand) */);
  // monta raízes domain → action → folha { label: subcommand + desc + [load_error] }
  // rótulos via tone: accent (domínio), muted ('— desc'), warn ('[load_error]')
  return tree(roots);
}
// printList: console.log de cada linha de buildListLines(sorted, { verbose })
```

**Decisão tree-vs-group (TG-06, desvio registrado):** o plano original era
`group() + tree()`, mas o `group` é de 2 níveis (chave → itens, §3) e a
listagem é uma hierarquia de 3 (`domain → action → subcommand`, com filho
extra em `verbose`); achatar em `group` perderia um nível. Ficou só
`tree()` — em pipe, indentação de 2 espaços/nível, sem ANSI e sem glifos;
em TTY, conectores. Diferenças fiéis vs. legado: a cor do domínio vira
`accent` (azul, `blue` 34) no lugar do ciano hardcoded (36) — só muda o
TTY; e o builder ordena uma **cópia** por `(domain, action, subcommand)`,
determinística independente da ordem de entrada. Resíduo fora do kit: o
cabeçalho `Plugins (N):` em `printList` ainda é BOLD hardcoded gated por
`isTTY` — o `buildListLines` é que é puro/kit.

## 5. Limitações conhecidas

| Limitação | Efeito | Workaround atual |
|---|---|---|
| `table` mede largura com `.length` (code units UTF-16) sobre o texto recebido | Célula já pintada conta os escapes ANSI como caracteres → colunas desalinham em TTY. Caso real: o piloto de milestones injeta `[ATIVO]`/`[fechado]` pintados na célula `#…` — em pipe sai exato, em TTY as linhas marcadas deslocam. Caracteres largos (CJK) e emoji também contam 1 (ou 2, surrogate) unidade, não a largura visual. | Usar a `table` com texto puro; pintar fora dela (ou aceitar o desalinhamento só-TTY). Não há medição ANSI-aware no kit hoje. |
| Truncamento da `table` usa `slice(0, w-1)`/`slice(0, 1)` por code unit | Pode partir um surrogate pair (emoji) ao truncar, gerando substituto/lone surrogate na célula cortada. | Evitar truncar texto com emoji na largura mínima, ou pré-encurtar o dado na origem do builder. |
| `badges` não saneia `\n`/`\r` no label (nem `tree`/`group` nos seus rótulos) | Label com quebra de linha quebra o contrato de 1 linha: o elemento de `details` carrega um `\n` embutido e o render imprime linhas extras. (`table`/`kv` saneiam via o mesmo helper; `badges`/`tree`/`group` repassam o label como veio.) | Sanitizar na origem do builder (ex.: trocar quebras por espaço antes de montar o item) — fora do contrato do componente. |

Se uma destas limitações virar dor real num plugin, o conserto é no kit
(`view.mjs`) com teste nas suítes `view-*.test.mjs` — não contornar com
ANSI/medição manual no plugin, que é exatamente o que a Fase 1 veio aposentar.

---

Referências: `src/lib/view.mjs` (JSDoc de contrato por componente),
`src/lib/colors.mjs` (seam `resolveUseColor`/`makePaint(s)`),
`src/github/check/milestones.mjs` e `src/_engine/list.mjs` (pilotos),
`docs/especificacoes/view-layer/` (spec VIEW-001..008, tasks TG-01..08).

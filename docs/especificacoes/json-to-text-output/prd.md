---
feature: "json-to-text-output"
type: prd
title: "Json To Text Output — PRD"
status: draft        # draft | not-started | in-progress | blocked | shipped | done
owner: "Matheus Maiberg"     # decisor de produto/negócio
updated: "2026-07-04" # YYYY-MM-DD (última edição)
created: "2026-07-04" # YYYY-MM-DD (não muda; idade real da spec p/ Dataview)
scope: "packages/cli/bin/prismanage.mjs + packages/cli/src/_engine/* + packages/cli/templates/claude/*"
aliases: ["json-to-text-output-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Json To Text Output

## 1. Problema e contexto

O `prismanage` expõe uma flag global `--json` que serializa um **envelope**
(`schema_version`, `status`, `results[]`, `duration_ms`, `retry_command`,
`unexpected`, `open_questions`, …) para todos os comandos de `check/sync/run/make`.
Esse envelope foi desenhado para dois consumidores ao mesmo tempo: **(a)** a IA
(Claude), que lia o JSON para extrair status/erro/dica, e **(b)** scripts/hooks
que faziam `JSON.parse`.

Servir os dois com o mesmo JSON custa caro para o consumidor mais frequente — a
IA. O envelope carrega ruído que a IA nunca usa (`schema_version`,
`duration_ms`, `retry_command`, aspas, chaves, escapes) e força o modelo a
parsear JSON quando o que ela precisa é **status + mensagem + dica**. O próprio
projeto já reconheceu isso: `templates/claude/commands/prismanage.md` diz, hoje,
"**Economia de contexto — NÃO use `--json`**".

O piloto já validou o caminho: `prismanage list` (ver
`packages/cli/src/_engine/list.mjs`, commit `4625b95`) **perdeu o `--json`** e
virou texto compacto, agrupado por domínio, sem ANSI quando em pipe, com um modo
`--names` para roteamento. Este PRD generaliza esse piloto para o CLI inteiro.

**Descoberta central da investigação (des-risca o épico):** o envelope JSON
**não** é emitido por cada plugin. Os plugins retornam objetos estruturados
(`{ ok, message, fix_hint, details }`); quem serializa é o **engine/bin**, em
apenas 3 pontos de `console.log(JSON.stringify(...))`
(`bin/prismanage.mjs:209` status, `:258` orquestrador de check, `:320`
dispatch domain-first). Os "~79 arquivos com `--json`" são, na esmagadora
maioria, **falsos positivos**: `gh ... --json` (GitHub CLI), `wrangler ...
--json`, leitura de `package.json`, checagem do artefato `api.json`,
`schemas-jsonld`, etc. — nada disso é o contrato de saída do prismanage. O
rip-out real é **centralizado**, não distribuído em 79 pontos.

## 2. Objetivos e não-objetivos

**Objetivos**
- **O1.** Definir um **contrato de saída em texto compacto, determinístico e
  estável** para `check/sync/run/make` (e `status`), tão inequívoco para a IA
  quanto o JSON — extraindo status/erro/dica com menos tokens. Critério de
  sucesso: um parser de referência (regex simples) extrai `status`, `message`,
  cada `detail`, `fix_hint` e `open_questions` de qualquer comando, coberto por
  testes de snapshot.
- **O2.** Centralizar a renderização num **único helper** (`_engine/render.mjs`)
  que o bin chama — troca-se o formato num lugar só, não em 79.
- **O3.** Remover o `--json` do CLI (parser + templates de prompt + docs) **sem
  quebrar** consumidores programáticos, migrando-os para **import direto das
  funções do engine** (o padrão já usado por `pre-push.cjs`, que importa
  `listPlugins()`).
- **O4.** Reduzir o custo de tokens da IA por comando (meta: envelope de ~15-20
  campos → 1 linha de cabeçalho + linhas de detalhe prefixadas).

**Não-objetivos (⛔)**
- ⛔ NÃO mudar `gh --json` / `wrangler --json` (CLIs de terceiros) — fora de
  escopo, são apenas transporte interno.
- ⛔ NÃO alterar a FORMA dos objetos que os plugins retornam ao engine
  (`{ ok, message, fix_hint, details, ... }`) — o contrato interno plugin→engine
  permanece. Só muda como o engine **renderiza** para stdout.
- ⛔ NÃO um "big-bang": nenhuma fase remove `--json` antes de os consumidores
  estarem migrados. `--json` só some depois de virar no-op por 1 release.
- ⛔ NÃO reintroduzir JSON como saída padrão em canto nenhum.

## 3. Estado atual (factual, com base no código)

**Onde o `--json` é emitido (o alvo real):**
- `packages/cli/bin/prismanage.mjs`
  - `:209` — `status` → `console.log(JSON.stringify(result, …))`
  - `:258` — `check <domain>` (orquestrador) → idem
  - `:320` — `<domain> <action> <sub>` (runner) → idem
  - As mesmas 3 seções têm um **ramo human-readable divergente** (o `else`),
    com formatação ad-hoc por comando (ícones `✓/⚠/✗`, `Dica:`, `→ próximo:`).
- `packages/cli/src/lib/args.mjs:35,83` — parser reconhece `--json` → `flags.json`.
- `packages/cli/src/_engine/runner.mjs:39-40` — thread `jsonMode` para o ctx.
- `packages/cli/src/_engine/context.mjs:14-61` — `makeLogger(jsonMode)` **silencia**
  `log.info/warn/success` quando `--json` (para não poluir o stdout do JSON).
- `packages/cli/src/_engine/orchestrator.mjs:33,63` — thread `jsonMode`.
- `packages/cli/src/build/run/full.mjs:24`, `build/run/cloudflare.mjs:26` — leem
  `args.flags.json` para propagar `jsonMode` a sub-runs (suprimir logs-filho).
- `packages/cli/src/_templates/{run,check}.mjs` — comentários/exemplos com `jsonMode`.

**O envelope (forma, de `runner.mjs`):**
```
{ schema_version:1, domain, action, subcommand, status:'ok'|'warn'|'error',
  duration_ms, dry_run, results:[{ name, ok, message, fix_hint, details[],
  open_questions[], ...extras }], retry_command, unexpected, open_questions[] }
```
Campos que os plugins às vezes anexam por fora do contrato base (`extras`):
`signals{isMain,dirty}` (agent check session), `pr_number`, `issue_number`,
`branch`, `next_command`, `result`, `path`.

**Quem consome o JSON hoje (`JSON.parse` sobre a saída do prismanage):**
- `templates/claude/hooks/pretool-guard.mjs:30-34` — `agent check session --json`
  → lê `results[0].signals.isMain` / `.dirty` / `.fix_hint`.
- `templates/claude/hooks/session-guard.mjs:23-27` — idem.
- `templates/claude/workflows/prismanage-task.mjs:117-122` — roda vários
  `github sync …/check … --json` e **lança erro** se a saída não for JSON; lê
  `results[0].ok`, `details` (regex `PR:.*/pull/(\d+)`), `branch`, `issue_number`.
- `templates/claude/workflows/plan-milestone.mjs:62`,
  `implement-milestone-issues.mjs:91` — chamam com `--json`.
- `packages/cli/hooks/pre-push.cjs` — **parcialmente migrado**: `:195` já importa
  `listPlugins()` direto; mas `:203,229` ainda rodam `… --json` + `JSON.parse`
  (`:209,234`) para plugins `when:['pre-push']` e `github check reviews`.

**Quem instrui a IA a usar `--json` (prompts):**
- `templates/claude/skills/prismanage.md:36,194,199` — recomenda `--json` para pipe.
- `templates/claude/commands/prismanage.md:3-9` — **já** desaconselha (direção certa).
- `templates/claude/agents/prismanage-orchestrator.md:80,92,113,114,131` — usa
  `--json` nos comandos do loop.

**O piloto de referência (`list`):** `printList()` em `list.mjs` — ordenação
determinística (`domain, action, subcommand`), agrupado por domínio
(`dom/\n  act/sub — desc`), ANSI só em TTY (`process.stdout.isTTY`), modo
`--names` (só `dom/act/sub`, um por linha). `listPlugins()` continua exportada
para consumo programático (dados estruturados sem serializar/parsear).

## 4. Solução proposta

### 4.1. Duas audiências, dois canais (decisão-chave)

O `--json` existia porque **uma** saída servia IA **e** scripts. Separamos:

1. **IA + humanos → contrato de TEXTO** em `stdout` (sem ANSI quando em pipe).
2. **Scripts/hooks que precisam de dados tipados → import direto da função do
   engine** (`runPlugin()`, `getStatus()`, `listPlugins()`), que **já retornam o
   objeto estruturado**. Sem roundtrip de serializar→parsear. Este padrão já
   existe (`pre-push.cjs` importa `listPlugins`).

Com isso o `--json` fica **redundante**: a IA lê texto; o script importa a
função. Ninguém precisa do envelope serializado no meio.

### 4.2. Contrato de saída em texto (o coração)

**Regras invariantes**
- Escrito só em `stdout`. **Logs de progresso (`log.info/warn/debug/success`) vão
  para `stderr`** — nunca poluem o contrato. (Hoje eles vazam no stdout em modo
  não-json; isso é corrigido.)
- Sem ANSI quando `!process.stdout.isTTY` (pipe/agente/CI) — igual ao piloto.
- Determinístico: mesma entrada ⇒ mesmos bytes (exceto `(<ms>ms)`, ver abaixo).
- Prefixos de linha são **tokens ASCII estáveis** (a IA e regex ancoram neles;
  não dependem de emoji nem de cor).

**Formato — comando único (`<domain> <action> <sub>`):**

```
<STATUS> <domain>/<action>/<subcommand>[ — <message>][ [dry-run]] (<ms>ms)
· <detail 1>
· <detail 2>
· <chave>: <valor>            # extras escalares (pr_number, branch, signal.*)
fix: <fix_hint>
→ <next_command>
? <open_question>
```

- `<STATUS>` ∈ `OK` | `AVISO` | `ERRO` (mapeia `ok`/`warn`/`error`). Sempre a
  1ª palavra da 1ª linha ⇒ parse trivial: `^(OK|AVISO|ERRO)\b`.
- `— <message>` só aparece se houver mensagem. Um `—` (em dash) separa.
- `[dry-run]` é uma tag literal quando `dry_run:true`.
- `(<ms>ms)` é o único campo não-determinístico; fica **no fim** da 1ª linha
  para não atrapalhar o parse do começo. (Suprimível via `PRISMANAGE_NO_TIMING=1`
  em testes/snapshots.)
- Linhas de detalhe: prefixo `· ` (U+00B7 + espaço). `details[]` vazio → linha
  em branco preservada (comportamento atual).
- **Extras estruturados** (o que o JSON tinha a mais): o render serializa
  escalares conhecidos como `· <chave>: <valor>` (ex.: `· pr_number: 512`,
  `· signal.isMain: true`, `· signal.dirty: false`). Objetos aninhados viram
  `<pai>.<filho>`. Assim um consumidor sem acesso a import ainda extrai por regex
  — mas o caminho preferido continua o import direto.
- `fix: ` — no máximo uma linha, só se `fix_hint` presente.
- `→ ` — `next_command`, se presente.
- `? ` — uma linha por `open_question`.

**Formato — orquestrador (`check <domain>`, N sub-checks):**

```
<STATUS> <domain> check — <n> ok, <m> aviso, <k> erro (<ms>ms)
<STATUS> <subcommand>[ — <message>]
· <detail…>
fix: <fix_hint>
```
Um bloco por sub-check, na ordem de execução (determinística). O cabeçalho
agrega a contagem — a IA lê a 1ª linha e sabe o veredito sem varrer o resto.

**`status`:** renderizado pelo mesmo helper (git/branch/plugins/wrangler/
milestone/next_action) em texto rotulado (`branch  …`, `git  …`), já existente
no ramo não-json de `bin:211-238` — apenas movido para o helper. `getStatus()`
continua exportada para consumo programático.

### 4.3. Helper central de output — `_engine/render.mjs`

Novo módulo com funções puras (recebem o objeto do runner/orquestrador/status,
devolvem string; ou escrevem em `stream = process.stdout`):
- `renderResult(result, { tty, timing })` — comando único.
- `renderCheck(result, …)` — orquestrador.
- `renderStatus(result, …)` — meta status.

O `bin/prismanage.mjs` deixa de ter os 3 `JSON.stringify` **e** os 3 ramos
human-readable divergentes: passa a chamar `render*()`. O `printList` do piloto
é o precedente; `render.mjs` é a generalização. **Um lugar** define o contrato.

### 4.4. Remoção do `--json`

- **Enquanto migra (Fases 1-3):** `--json` continua funcionando, intacto —
  additivo, zero quebra.
- **Fase 4 (depreciação):** `--json` vira **no-op**: o bin ignora a flag e
  imprime o **texto**; um aviso de 1 linha vai para `stderr`
  (`aviso: --json foi descontinuado; a saída de texto é o contrato — scripts
  devem importar runPlugin()/getStatus()`). Como `args.mjs` já aceita a flag,
  passá-la **não quebra** (não vira "flag desconhecida"). Templates de prompt e
  workflows perdem o `--json`.
- **Fase 5 (remoção dura):** remove `--json` de `args.mjs` + help + docs;
  changelog + bump. (Opcional adiar para o próximo major.)

## 5. Requisitos

**Funcionais** — ver [ears.md](ears.md) (JTT-001..). Resumo: contrato de texto
determinístico; helper central; logs em stderr; sem ANSI em pipe; extras
escalares parseáveis; `--json` no-op→removido em fases; consumidores migrados
para import direto; prompts sem `--json`.

**Não-funcionais**
- **Token-eficiência:** saída de sucesso típica ≤ 1 linha; erro típico ≤ 5 linhas.
- **Determinismo:** snapshot-testável (com `PRISMANAGE_NO_TIMING`).
- **Compat:** nenhuma quebra de consumidor entre fases (additivo até a Fase 4).
- **i18n:** rótulos em pt-BR (`AVISO`/`ERRO`) — alinhado ao resto do CLI.
- **Perf:** render é string-building puro; sem custo mensurável.

## 6. Decisões pendentes (💬)

- 💬 **D-01** Tokens de status: `OK/AVISO/ERRO` (pt-BR) vs `OK/WARN/ERR` (ASCII
  neutro, ~1 token). Proposta: `OK/AVISO/ERRO`. → [decisions.md](decisions.md)
- 💬 **D-02** Manter `(<ms>ms)` na saída de agente? (Ruído para IA.) Proposta:
  manter, mas no fim da linha + `PRISMANAGE_NO_TIMING` para snapshots.
- 💬 **D-03** Fase 5 (remoção dura de `--json` do parser) sai em minor ou fica
  para o próximo major? Proposta: no-op em minor; remoção dura no próximo major.
- 💬 **D-04** Prefixo de detalhe `· ` (U+00B7) vs `- ` (ASCII puro). `·` já é o
  usado no ramo atual; ASCII é mais universal para regex. Proposta: `· `.

## 7. Fases de entrega

| Fase | Escopo | Afeta prod? | Risco |
|---|---|---|---|
| **0** | Piloto `list` (feito — `list.mjs`, commit `4625b95`) | — | — |
| **1** | `_engine/render.mjs` + contrato + logs→stderr + testes de snapshot. `--json` intacto. | Additivo | Baixo |
| **2** | Domínio `github` (maior + tem consumidor `prismanage-task`) adota o helper; migra `prismanage-task.mjs` e a parte de reviews do `pre-push.cjs` para import direto. | Additivo | Médio |
| **2b** | `agent check session` + `pretool-guard.mjs`/`session-guard.mjs` migram para import direto (`signals`). | Additivo | Médio |
| **3** | Demais domínios (content, build, docs, setup, release, wrangler, functions, tools) via helper; snapshot por domínio. | Additivo | Baixo |
| **4** | `--json` vira no-op + aviso stderr; remove `--json` dos prompts (skill/commands/agents) e workflows; guia de migração p/ repos consumidores; re-materializar templates. | Comportamental | Médio |
| **5** | Remove `--json` de `args.mjs` + help + docs; changelog + bump. | Comportamental | Baixo |

Incremental por construção: como a renderização já é central, "migrar um
domínio" é sobretudo **adotar o helper + garantir que extras estruturados
virem linhas parseáveis + migrar os consumidores daquele domínio**. A superfície
real de edição é ~20-25 arquivos, **não 79**.

## 8. Riscos e mitigações

| Risco | Mitigação |
|---|---|
| IA perde capacidade de parsear status/erro/dica | Contrato rígido e documentado (§4.2) + **testes de parsing** (regex de referência extrai status/message/fix_hint) + snapshots por domínio. |
| Consumidores programáticos quebram (`JSON.parse`) | Migrar para **import direto** ANTES de tocar no `--json` (Fases 2/2b). `--json` fica additivo até a Fase 4 e no-op (não "flag desconhecida") na 4. |
| `signals`/extras aninhados somem do texto | Render serializa escalares como `· chave: valor` (`signal.isMain: true`); consumidor tipado usa import direto. |
| Repos consumidores (ex.: fimdatrilha `.claude/skills/prismanage.md`) ficam desatualizados | Guia de migração + re-materializar via `prismanage setup run claude`; templates são a fonte. |
| Log interleaving quebra snapshot | Logs vão para **stderr**; stdout carrega só o contrato. |
| Timing não-determinístico falha testes | `(<ms>ms)` no fim da linha + `PRISMANAGE_NO_TIMING=1`. |
| Ordem de migração errada expõe janela de quebra | Consumidor sempre migra na mesma fase (ou antes) do domínio que ele consome. |

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md) · [tests.md](tests.md)

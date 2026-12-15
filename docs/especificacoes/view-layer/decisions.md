---
feature: "view-layer"
type: decisions
title: "View Layer — Decisões"
updated: "2026-12-15" # YYYY-MM-DD (última edição)
created: "2026-07-13" # YYYY-MM-DD (não muda)
aliases: ["view-layer-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# View Layer — Decisões (log ADR-lite)

## D-06 — `tree()` em vez de `group()`+`tree()` no piloto do `list` (#40)
- **Data:** 2026-12-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** o piloto `senescal list` usa só `tree()` (hierarquia de 3 níveis `domain → action → subcommand`), sem `group()` — desvio do plano original `group()`+`tree()` registrado no TG-06 (#40).
- **Contexto / porquê:** a listagem é uma árvore de 3 níveis, não seções planas de 2; o `group()` é de 2 níveis (chave → itens) e achatar nele perderia um nível da hierarquia. Os separadores em branco do `group()` (linha `''` entre grupos) ainda conflitam com o formato token-eficiente do `list`, pensado para pipe/agente.
- **Alternativas rejeitadas:** seções planas via `group()` — brancos por domínio a cada seção e perda da hierarquia de ações; `group()`+`tree()` combinados — o nível extra do `group` não representa nada na estrutura (não há 4º nível para o `tree` desenhar sob a seção).
- **Impacto:** `src/_engine/list.mjs` (`buildListLines`); TG-06; VIEW-008; decisão já citada em `tasks.md` (TG-06) e em `packages/cli/docs/view-layer.md` §4 (Piloto 2).

## D-05 — Equivalência funcional, não byte-a-byte, nos pilotos (VIEW-008)
- **Data:** 2026-12-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** o critério de equivalência dos pilotos migrados é funcional (mesmas linhas de dado, VIEW-008), não identidade byte-a-byte com o output legado; o snapshot trava o layout NOVO produzido pelo kit.
- **Contexto / porquê:** migrar para `table()` muda o desenho por construção — o piloto de milestones, por exemplo, ganhou header (`#`/`Milestone`/`Progresso`) e alinhamento em colunas onde antes havia uma string corrida por milestone. Os dados e o conteúdo de cada campo são os mesmos; só a apresentação muda.
- **Alternativas rejeitadas:** `table()` de 1 coluna para preservar os bytes legados — o kit viraria fachada sobre o desenho inline antigo e nenhuma migração ganharia alinhamento/agrupamento reais.
- **Impacto:** `src/github/check/milestones.mjs` (`buildMilestoneLines`, TG-05) e `src/_engine/list.mjs` (`buildListLines`, TG-06); VIEW-008; snapshots em `test/view-*.test.mjs`; nota fiel em `packages/cli/docs/view-layer.md` §4 (Piloto 1).

## D-04 — Layout e tolerância da `table()`: sem divisor, separador de 2 espaços, mínimo de coluna 1
- **Data:** 2026-12-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** a `table()` não desenha divisores/bordas; o separador default é 2 espaços; ao encolher para caber em `width`, a coluna mais larga cede até o mínimo de 1 — e esse mínimo prevalece sobre `width` (a linha pode exceder `width`); célula truncada usa ellipsis `…` (`slice(0, w-1) + '…'`, ou o primeiro caractere se `w === 1`); opts inválidas são toleradas e caem para o default, nunca lançam por formato.
- **Contexto / porquê:** o kit é texto puro para `details` (pipe/agente/CI são o consumidor principal), então borda/divisor só custaria largura sem informação; a tolerância a opts segue o contrato dos demais componentes (entrada inválida → default), para um `width`/`separator` ruim de um chamador não derrubar o comando inteiro. Limitação aceita na época e documentada: a largura é medida por `.length`, que conta escapes ANSI como caracteres — célula já pintada causa desalinhamento em TTY (uso esperado é texto puro; pintar fora da tabela).
- **Alternativas rejeitadas:** tabela com divisores/bordas — ruído e largura gastos num formato cujo alvo é pipe token-eficiente; lançar erro em opt inválida — quebra o contrato tolerante do kit; medição ANSI-aware — não existe no kit (é a limitação aceita acima, não comportamento escondido).
- **Impacto:** `src/lib/view.mjs` (`table`); TG-02; VIEW-004; contrato em `packages/cli/docs/view-layer.md` §3 (`table`) e limitação em §5.

## D-03 — Seam pura para testar TTY sem PTY (`resolveUseColor`/`makePaint(s)`/`makeTone`)
- **Data:** 2026-12-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** a regra de cor ganhou uma seam pura e aditiva — `resolveUseColor({ isTTY, noColor })` e `makePaint`/`makePaints` em `colors.mjs`, e `makeTone(enabled)` em `view.mjs` — sobre o `useColor` de import-time, que permanece intocado como fonte única em runtime.
- **Contexto / porquê:** testar o ramo colorido e o ramo puro exige variar TTY/`NO_COLOR`, mas `useColor` é resolvido uma vez no import; sem seam, o teste dependeria de um PTY real. A seam pura exercita os dois ramos deterministicamente sem mudar a regra de import-time que garante pipe sem ANSI.
- **Alternativas rejeitadas:** PTY nos testes — indisponível no Windows/CI onde a suíte roda; relaxar a regra import-time (reavaliar `isTTY`/`NO_COLOR` a cada chamada) — destrói o determinismo "cor só em TTY" e faz env/TTY pós-import virar chave, contrariando VIEW-001/VIEW-002.
- **Impacto:** `src/lib/colors.mjs` (`resolveUseColor`, `makePaint`, `makePaints`) e `src/lib/view.mjs` (`makeTone`); TG-01/TG-07; VIEW-001..003; suítes `test/view-tone.test.mjs` e afins.

## D-02 — Defaults do kit derivados de `useColor` (`tree` conectores, `progress` barra)
- **Data:** 2026-12-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** os defaults que dependem de cor/TTY derivam do `useColor` resolvido no import — `tree` (`connectors`) e `progress` (`bar`), além do `tone` — de modo que TTY com `NO_COLOR` cai nos modos pipe dos três; override só via opts explícitas (`connectors`/`bar`), reservadas a teste/chamador explícito.
- **Contexto / porquê:** fonte única da resolução TTY/`NO_COLOR` dentro dos componentes: nenhum componente reavalia `process.stdout.isTTY` ou `NO_COLOR` por conta própria, então cor, conectores e barra ligam/desligam juntos e o pipe sai uniformemente puro (VIEW-002).
- **Alternativas rejeitadas:** cada componente reavaliando `isTTY`/`NO_COLOR` — N fontes de verdade, com risco de cor desligada e barra ligada (ou o inverso) no mesmo output; exigir opt explícita para ligar conectores/barra — todo plugin teria de repetir a regra que o kit existe para centralizar.
- **Impacto:** `src/lib/view.mjs` (`tone`, `tree`, `progress`) sobre `useColor` de `src/lib/colors.mjs`; TG-01/TG-03/TG-04; VIEW-001, VIEW-002, VIEW-006, VIEW-007; contrato em `packages/cli/docs/view-layer.md` §2/§3.

## D-01 — Fase 1: kit funcional aditivo vs Fase 2: descritor declarativo + renderer central
- **Data:** 2026-12-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** a Fase 1 entrega o kit funcional aditivo — componentes puros (`tone`/`table`/`group`/`tree`/`badges`/`kv`/`progress`) retornando `string[]` retrocompatíveis com o `details` atual; a Fase 2 (descritor declarativo `view` + renderer central para TTY/pipe/JSON/Markdown) fica fora de escopo deste milestone, a reavaliar só com demanda real de JSON/Markdown.
- **Contexto / porquê:** o problema imediato era 99 plugins reinventando formatação sobre um contrato que já devolve `details` em strings — componentes puros resolvem sem tocar o contrato de plugin nem reescrever os 99 plugins; o descritor declarativo só se paga quando houver um segundo alvo de render (JSON/Markdown) para justificar o renderer central.
- **Alternativas rejeitadas:** começar pelo descritor declarativo + renderer central — não-objetivo explícito do PRD (§2) para esta fase, troca o contrato inteiro dos plugins antes de provar o kit em uso; reescrever os 99 plugins nesta entrega — explicitamente fora de escopo (§2), migrando-se só os 2 pilotos.
- **Impacto:** `prd.md` §2/§4/§6/§7; TG-01..TG-08 entregues na Fase 1; VIEW-001..008; Fase 2 permanece backlog exigindo milestone próprio.

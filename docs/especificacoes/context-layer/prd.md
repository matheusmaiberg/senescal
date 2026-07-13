---
feature: "context-layer"
type: prd
title: "Context Layer — camada unificada de contexto para agentes e hooks"
status: draft
owner: "Matheus Maiberg"
updated: "2026-07-13"
created: "2026-07-13"
scope: "packages/cli/src/lib/context/ (tipos/render/ponteiros) + packages/cli/src/github/lib/ (leitura/escrita de comentário) + clientes: session-rehydrate, check context, issues-from-spec, sync review"
aliases: ["context-layer-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Context Layer

Metade desta arquitetura já existe no prismanage — só não está unificada. `github check context --agent-format` já cospe contexto em texto plano pra injetar num subagente; `sync journal` e `sync review` já são contexto durável no GitHub (marcadores `prismanage:journal` e `prismanage:review c<N>`); `issues-from-spec` já ancora por marcador `prismanage:spec`; e o hook `session-rehydrate` já re-injeta ponteiros no clear/compact. Os tijolos existem. Falta o cimento: um módulo que esconde o **formato** dos arquivos/comentários atrás de **tipos**, para que ninguém a jusante — nem agente, nem hook — dependa do texto de saída de um comando. Esta feature extrai essa Context Layer e a valida em cima de dois contratos que decidem se ela funciona com agentes em paralelo: **concorrência de escrita** e **proveniência do contexto**.

## 1. Problema e contexto
- Cada agente (reviewer, implementor, planner) redescobre o repo do zero e o prompt de contexto é escrito na mão.
- Produtor e consumidor estão acoplados por **string**, não por tipo: o hook [session-rehydrate.mjs](../../../packages/cli/templates/claude/hooks/session-rehydrate.mjs) é um `renderForRole` feito à mão — raspa o stdout de `check context`, `agent check list` e `github check queue` (inclusive grep por substring em pt-BR). Muda o formato de um comando, quebra o hook.
- Já existem **3 namespaces de marcador** (`spec`, `journal`, `review`), cada um reimplementando parse/emit de regex — o `issues-from-spec` já teve bug de cross-match (`view` vs `view-layer`) por isso.
- Achados de review morrem no chat, não vão pro PR. Contexto durável não fecha o loop.

## 2. Objetivos e não-objetivos
- ✅ Módulo tipado `readContext / editContext / upsertContextComment / renderForRole` que esconde o formato.
- ✅ `ContextPacket` normalizado com **proveniência** (ponteiro vs fato vs afirmação-de-agente), **frescor** (carimbo de geração) e **completude por seção**.
- ✅ Contrato de **concorrência de escrita** (sem lost-update silencioso) antes de qualquer escritor.
- ✅ Consolidar os 4 namespaces de marcador num único util de parse/emit.
- ✅ Dogfood: o `session-rehydrate` passa a consumir `renderForRole` em vez de raspar 3 stdouts.
- ⛔ Não reescrever todos os comandos de uma vez — clientes migram por fase.
- ⛔ Não introduzir armazenamento de contexto fora de GitHub+FS (sem banco/serviço novo).

## 3. Estado atual (factual, com base no código)
- `src/github/check/context.mjs` — agregador de sessão; `--agent-format` emite `KEY: value` pra injetar em subagente; importa `HEADER_RE` de `sync/review.mjs` pra classificar reviews.
- `src/github/lib/journal.mjs` — CRUD de comentário + parse de diário; marcador `prismanage:journal`; append idempotente; PATCH é **last-write-wins** (sem ETag).
- `src/github/lib/github.mjs` — barril camada-3; **GitHub só aqui**, `src/lib/` é cross-domain sem chamada de rede.
- `templates/claude/hooks/session-rehydrate.mjs` — SessionStart em `clear|compact`, role-scoped, fail-open; **raspa stdout** de 3 comandos.
- Marcadores: `prismanage:spec` (issues-from-spec), `prismanage:journal`, `prismanage:review c<N>` — 3 parses independentes.

## 4. Solução proposta
Split respeitando a camada existente: **tipos/render/ponteiros** genéricos em `src/lib/context/`; **leitura/escrita de comentário** (toca GitHub) em `src/github/lib/`. `readContext(ref)` junta body+journal+reviews+spec num `ContextPacket` degradável (`Promise.allSettled`, completude marcada por seção). `renderForRole(packet, role)` deriva o papel do registry de **personas** existente (não um enum novo) e emite o texto injetável. `upsertContextComment` reusa o padrão de marcador âncora, agora vindo de um util único. Escrita sob contrato de concorrência (compare-and-set ou append-only), nunca last-write-wins silencioso.

## 5. Requisitos
Ver [ears.md](ears.md) (`CTX-001..015`). Não-funcionais: hooks fail-open com timeout; packet cacheado por ref pra não multiplicar chamadas GitHub no fan-out de N agentes.

## 6. Decisões pendentes (💬)
- Estratégia de concorrência: append-only (mais simples, seguro) vs compare-and-set com re-fetch (menos ruído no comentário). Registrar em [decisions.md](decisions.md).
- `ctx` vira 4º namespace de marcador ou o briefing reusa `journal`/`spec`? Decidir no TG-01.

## 7. Fases de entrega
- **Fase 1 — Fundação + gates:** marcador canônico, `ContextPacket`, contrato de concorrência, `readContext`, validação de ponteiro. Os gates vêm **antes** do plumbing.
- **Fase 2 — Escritores + renderer + cache:** `upsertContextComment`, `editContext`, `renderForRole`, cache do packet.
- **Fase 3 — Clientes (dogfood):** rehydrate consome renderForRole; check context vira renderer fino; issues-from-spec semeia briefing; reviewers persistem no PR.

## 8. Riscos e mitigações
| Risco | Mitigação |
|---|---|
| Lost-update com agentes concorrentes | Contrato de concorrência é gate da Fase 1 (TG-03), não afterthought |
| Contexto de agente vira verdade e envenena ciclos | Schema separa fato/ponteiro/afirmação e marca não-verificado (TG-02) |
| Ponteiro apodrece igual a fato (path renomeado) | Validação de resolução path/glob/EARS marca stale (TG-05) |
| Fan-out multiplica chamadas GitHub | Cache do packet por ref, TTL curto (TG-09) |
| Extração quebra comportamento | Testes de caracterização antes da extração; clientes migram um a um |

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md)

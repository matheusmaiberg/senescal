---
feature: "context-layer"
type: ears
title: "Context Layer — EARS"
updated: "2026-07-13"
created: "2026-07-13"
prefix: "CTX"
aliases: ["context-layer-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — Context Layer

Requisitos numerados e testáveis derivados do [prd.md](prd.md). Prefixo `CTX`.

## 1. Marcador canônico

**CTX-001** — O sistema deve expor um único util de parse/emit de marcador de comentário PARAMETRIZADO pelo namespace (aceitando qualquer namespace literal — hoje `spec`, `journal`, `review`; `ctx` SOMENTE se a decisão pendente em `decisions.md` criar um 4º), comparando o namespace por igualdade EXATA (nunca por prefixo — `view` não casa `view-layer`).

**CTX-002** — O sistema deve fazer todo escritor de comentário durável emitir e reconhecer seu marcador via esse util, sem regex de marcador reimplementada por comando.

## 2. ContextPacket (proveniência, frescor, completude)

**CTX-003** — O `ContextPacket` deve classificar cada item entre ponteiro, fato e afirmação-de-agente DERIVANDO a classe da FONTE/autor (comentário de diário ou review assinado por um ator de `ACTORS` → afirmação-de-agente; path/glob/id EARS → ponteiro; corpo da issue ou comentário humano → fato), e marcar toda afirmação-de-agente como não-verificada.

**CTX-004** — Cada seção do packet deve carregar um estado de completude (`authoritative` | `best-effort` | `missing`), de modo que um consumidor nunca receba packet meio-vazio como se fosse completo.

**CTX-005** — O packet deve carimbar sua geração (timestamp/etag por ref) para que o consumidor detecte staleness antes de agir.

## 3. Concorrência de escrita

**CTX-006** — SE dois escritores mutam o mesmo comentário durável, o sistema deve prevenir lost-update. Como o PATCH de comentário do GitHub NÃO oferece If-Match/compare-and-set atômico, o mecanismo DEFAULT é append-only; qualquer caminho read-mutate-write (ex.: `appendJournalEntry`) deve re-buscar o body imediatamente antes de escrever e NUNCA fazer PATCH cego last-write-wins. A estratégia final (append-only vs re-fetch+merge, esta ainda com janela TOCTOU) é registrada em `decisions.md` (TG-03).

## 4. Leitura / montagem

**CTX-007** — `readContext(ref)` deve montar o packet a partir de body + journal + reviews + spec de forma tolerante a falha (`Promise.allSettled`), degradando com a completude marcada por seção em vez de falhar ou mentir.

## 5. Ponteiros

**CTX-008** — QUANDO o packet referencia um arquivo, glob ou id EARS, o sistema deve validar a resolução e marcar o ponteiro como stale se ele não resolver mais.

## 6. Escrita

**CTX-009** — `upsertContextComment(ref, section, payload)` deve escrever ancorado por marcador de forma idempotente (re-execução não duplica comentário) e respeitar `--dry-run`. O corpo escrito deve permanecer MARKDOWN LEGÍVEL POR HUMANO; metadados de máquina (proveniência, frescor, completude) vão no marcador invisível `<!-- prismanage:... -->` ou em bloco cercado, nunca substituindo a prosa legível (contrato de DUPLO PÚBLICO — o mesmo comentário serve máquina e humano, como o diário/review hoje).

## 7. Render por papel

**CTX-010** — `renderForRole(packet, role)` deve derivar o CONJUNTO de papéis do registry canônico `ACTORS` (`github/lib/actors.mjs`), que está sempre populado, e usar o registry de `personas` apenas como override OPCIONAL de identidade (nome/conta GitHub) — nunca um enum de papel novo paralelo. QUANDO não houver persona configurada (núcleo: `PERSONAS_DEFAULT` `{}`), o render deve degradar para `renderActor(role)` sem falhar, e emitir o texto injetável escopado a esse papel.

## 8. Custo

**CTX-011** — O sistema deve cachear o packet por ref (TTL curto) para que N consumidores ou agentes em paralelo não multipliquem as chamadas ao GitHub.

## 9. Clientes (dogfood)

**CTX-012** — QUANDO o hook `session-rehydrate` re-injeta contexto, ele deve obter o texto JÁ RENDERIZADO POR PAPEL via um ÚNICO comando (`github check context --role <papel>` — o renderer fino do CTX-013) em vez de raspar o stdout de `check context`, `agent check list` e `github check queue`, PRESERVANDO o contrato do hook: timeout curto e fail-open (qualquer erro → exit 0 silencioso, nunca trava a sessão) e o escopo orquestrador-vs-thread atual.

**CTX-013** — O `github check context` deve virar um renderer fino sobre `readContext`, aceitando `--role` e `--issue`.

**CTX-014** — QUANDO `issues-from-spec` cria uma sub-issue, ele deve semear o briefing do implementor (goal + arquivos + EARS + gates + deps) via `upsertContextComment`.

**CTX-015** — QUANDO um reviewer termina, ele deve persistir os achados assinados no PR, e um re-review deve ler as rodadas anteriores.

## 10. Loop de feedback

**CTX-016** — QUANDO um reviewer persiste um verdict (`approve`|`needs_fixes`|`reject`), o sistema deve registrá-lo de forma LEGÍVEL POR MÁQUINA no packet (verdict + ciclo + ref), reusando o `HEADER_RE` já existente, de modo que uma iteração futura possa correlacionar o verdict com os ponteiros/gates do briefing. Esta feature apenas EXPÕE o sinal estruturado; consumir o loop (medir se o briefing ajudou) fica explicitamente FORA DE ESCOPO.

## 11. Fronteira de camadas

**CTX-017** — Os módulos em `src/lib/context/` (tipos/render/ponteiros) NÃO devem fazer chamada de rede nem importar `github/lib/*`; toda IO ao GitHub fica em `src/github/lib/*` (leitura/escrita de comentário). Invariante de camada — verificável por import-lint ou gate de review.

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| CTX-001..002 | Marcador | `src/github/lib/markers.mjs` |
| CTX-003..005 | Packet | `src/lib/context/packet.mjs` |
| CTX-006 | Concorrência | `src/github/lib/journal.mjs` |
| CTX-007 | Leitura | `src/github/lib/context-read.mjs` |
| CTX-008 | Ponteiros | `src/lib/context/pointers.mjs` |
| CTX-009 | Escrita | `src/github/lib/context-write.mjs` |
| CTX-010 | Render | `src/lib/context/render.mjs` |
| CTX-011 | Cache | `src/lib/context/packet.mjs`, `src/lib/cache.mjs` |
| CTX-012..015 | Clientes | `hooks/session-rehydrate.mjs`, `github/check/context.mjs`, `github/make/issues-from-spec.mjs`, `github/sync/review.mjs` |
| CTX-016 | Loop de feedback | `src/lib/context/packet.mjs` (campo verdict), `github/sync/review.mjs` (HEADER_RE) |
| CTX-017 | Fronteira de camadas | invariante: `src/lib/context/*` sem import de `github/lib/*` nem rede |

> **Nota de proveniência dos requisitos:** CTX-001/003/006/009/010/012 foram endurecidos e CTX-016/017 adicionados numa review de EARS (compatibilidade com o modelo de agente: `ACTORS` como registry de papéis, ausência de If-Match no PATCH do GitHub, hook em processo separado, duplo público). Ver `decisions.md`.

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

**CTX-001** — O sistema deve expor um único util de parse/emit de marcador de comentário (`spec`, `journal`, `review`, `ctx`), comparando o namespace por igualdade exata (nunca por prefixo — `view` não casa `view-layer`).

**CTX-002** — O sistema deve fazer todo escritor de comentário durável emitir e reconhecer seu marcador via esse util, sem regex de marcador reimplementada por comando.

## 2. ContextPacket (proveniência, frescor, completude)

**CTX-003** — O `ContextPacket` deve classificar cada item entre ponteiro, fato e afirmação-de-agente, e marcar toda afirmação-de-agente como não-verificada.

**CTX-004** — Cada seção do packet deve carregar um estado de completude (`authoritative` | `best-effort` | `missing`), de modo que um consumidor nunca receba packet meio-vazio como se fosse completo.

**CTX-005** — O packet deve carimbar sua geração (timestamp/etag por ref) para que o consumidor detecte staleness antes de agir.

## 3. Concorrência de escrita

**CTX-006** — SE dois escritores mutam o mesmo comentário durável, o sistema deve prevenir lost-update (append-only ou compare-and-set com re-fetch), nunca last-write-wins silencioso.

## 4. Leitura / montagem

**CTX-007** — `readContext(ref)` deve montar o packet a partir de body + journal + reviews + spec de forma tolerante a falha (`Promise.allSettled`), degradando com a completude marcada por seção em vez de falhar ou mentir.

## 5. Ponteiros

**CTX-008** — QUANDO o packet referencia um arquivo, glob ou id EARS, o sistema deve validar a resolução e marcar o ponteiro como stale se ele não resolver mais.

## 6. Escrita

**CTX-009** — `upsertContextComment(ref, section, payload)` deve escrever ancorado por marcador de forma idempotente (re-execução não duplica comentário) e respeitar `--dry-run`.

## 7. Render por papel

**CTX-010** — `renderForRole(packet, role)` deve derivar o papel do registry de personas existente (não um enum novo paralelo) e emitir o texto injetável escopado a esse papel.

## 8. Custo

**CTX-011** — O sistema deve cachear o packet por ref (TTL curto) para que N consumidores ou agentes em paralelo não multipliquem as chamadas ao GitHub.

## 9. Clientes (dogfood)

**CTX-012** — QUANDO o hook `session-rehydrate` re-injeta contexto, ele deve consumir `renderForRole` em vez de raspar o stdout de `check context`, `agent check list` e `github check queue`.

**CTX-013** — O `github check context` deve virar um renderer fino sobre `readContext`, aceitando `--role` e `--issue`.

**CTX-014** — QUANDO `issues-from-spec` cria uma sub-issue, ele deve semear o briefing do implementor (goal + arquivos + EARS + gates + deps) via `upsertContextComment`.

**CTX-015** — QUANDO um reviewer termina, ele deve persistir os achados assinados no PR, e um re-review deve ler as rodadas anteriores.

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

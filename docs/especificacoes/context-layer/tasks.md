---
feature: "context-layer"
type: tasks
title: "Context Layer — Tasks"
status: draft
updated: "2026-07-13"
created: "2026-07-13"
prefix: "CTX"
aliases: ["context-layer-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — Context Layer

Plano de implementação em **grupos de tarefa (TG)**, em ordem de dependência, cada um mapeado a IDs `CTX-NNN` do [ears.md](ears.md).

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## Pré-requisitos / correções de spec
<!-- Nenhum bloqueador externo. Fase 1 é fundação; os gates (concorrência/proveniência) vêm antes do plumbing. -->

## FASE 1 — Fundação tipada e gates de contrato

### TG-01 — Marcador canônico único  ·  EARS: CTX-001, CTX-002
**Arquivos:** `src/github/lib/markers.mjs`, `src/github/lib/journal.mjs`, `src/github/sync/review.mjs`, `src/github/make/issues-from-spec.mjs`
- [ ] **Test:** parse/emit de `spec|journal|review|ctx`; namespace por igualdade exata (`view` ≠ `view-layer`); metachars (`c++`) não quebram
- [ ] **Impl:** util único; migrar os 3 namespaces existentes para consumi-lo
- [ ] **Review:** nenhum comando reimplementa regex de marcador depois

### TG-02 — ContextPacket: proveniência + frescor + completude  ·  EARS: CTX-003, CTX-004, CTX-005
**Arquivos:** `src/lib/context/packet.mjs`
- [ ] **Test:** afirmação-de-agente sai marcada não-verificada; seção sem dado sai `missing`; packet carrega carimbo de geração
- [ ] **Impl:** tipo `ContextPacket` + construtores que exigem proveniência/completude por item
- [ ] **Review:** impossível montar packet sem marcar completude de cada seção
Depende de: TG-01

### TG-03 — Contrato de concorrência de escrita  ·  EARS: CTX-006
**Arquivos:** `src/github/lib/journal.mjs`
- [ ] **Test:** dois writers simulados no mesmo comentário não causam lost-update; append-only preserva ambos
- [ ] **Impl:** append-only ou compare-and-set com re-fetch no CRUD de comentário
- [ ] **Review:** nenhum caminho de escrita faz PATCH cego last-write-wins
Depende de: TG-01

### TG-04 — readContext (montagem degradável)  ·  EARS: CTX-007
**Arquivos:** `src/github/lib/context-read.mjs`
- [ ] **Test:** falha de uma fonte (rate-limit) degrada só aquela seção (`best-effort`/`missing`), packet não mente
- [ ] **Impl:** junta body+journal+reviews+spec via `Promise.allSettled` → `ContextPacket`
- [ ] **Review:** nenhuma seção autoritativa quando a fonte falhou
Depende de: TG-02

### TG-05 — Validação de ponteiro  ·  EARS: CTX-008
**Arquivos:** `src/lib/context/pointers.mjs`
- [ ] **Test:** path/glob inexistente e id EARS ausente saem marcados `stale`; válidos passam
- [ ] **Impl:** resolve arquivo/glob no repo e id EARS no ears.md; anota stale no packet
- [ ] **Review:** ponteiro morto nunca é injetado como válido
Depende de: TG-02

## FASE 2 — Escritores, renderer e cache

### TG-06 — upsertContextComment idempotente  ·  EARS: CTX-009
**Arquivos:** `src/github/lib/context-write.mjs`
- [ ] **Test:** re-execução não duplica; `--dry-run` não escreve; ancoragem por marcador do TG-01
- [ ] **Impl:** upsert ancorado por marcador (update do mesmo comentário)
- [ ] **Review:** re-run é no-op idempotente; dry-run só imprime
Depende de: TG-01, TG-03

### TG-07 — editContext (read-mutate-write sob concorrência)  ·  EARS: CTX-006, CTX-009
**Arquivos:** `src/github/lib/context-write.mjs`
- [ ] **Test:** mutação concorrente não perde escrita do outro writer
- [ ] **Impl:** `editContext(ref, mutator)` read→muta→write sob o contrato do TG-03
- [ ] **Review:** sem janela de lost-update entre read e write
Depende de: TG-03, TG-04

### TG-08 — renderForRole via personas  ·  EARS: CTX-010
**Arquivos:** `src/lib/context/render.mjs`
- [ ] **Test:** papel derivado do registry de personas; reviewer não recebe journal inteiro; snapshot por papel
- [ ] **Impl:** `renderForRole(packet, role)` escopado por papel, reusando `personas`
- [ ] **Review:** nenhum enum de papel novo paralelo às personas
Depende de: TG-04

### TG-09 — cache do packet por ref  ·  EARS: CTX-011
**Arquivos:** `src/lib/context/packet.mjs`, `src/lib/cache.mjs`
- [ ] **Test:** N leituras da mesma ref → 1 montagem dentro do TTL; invalida ao expirar
- [ ] **Impl:** memoização por ref sobre o `cache.mjs` existente
- [ ] **Review:** fan-out de N agentes não multiplica chamadas GitHub
Depende de: TG-04

## FASE 3 — Clientes (dogfood)

### TG-10 — session-rehydrate consome renderForRole  ·  EARS: CTX-012
**Arquivos:** `templates/claude/hooks/session-rehydrate.mjs`
- [ ] **Test:** hook injeta a partir do packet, sem raspar stdout dos 3 comandos; fail-open preservado
- [ ] **Impl:** trocar o scraping por `renderForRole(packet, papel)`
- [ ] **Review:** timeout/fail-open mantidos; role-scope orquestrador vs thread intacto
Depende de: TG-08

### TG-11 — check context vira renderer fino  ·  EARS: CTX-013
**Arquivos:** `src/github/check/context.mjs`
- [ ] **Test:** `--agent-format` equivalente ao atual (snapshot); `--role`/`--issue` novos
- [ ] **Impl:** reescrever sobre `readContext` + `renderForRole`
- [ ] **Review:** `--json` continua estruturado; sem regressão de saída
Depende de: TG-04, TG-08

### TG-12 — issues-from-spec semeia briefing  ·  EARS: CTX-014
**Arquivos:** `src/github/make/issues-from-spec.mjs`
- [ ] **Test:** sub-issue nasce com briefing (goal + arquivos + EARS + gates + deps) via upsert; re-run idempotente
- [ ] **Impl:** semear briefing por sub-issue com `upsertContextComment`
- [ ] **Review:** briefing é ponteiro+instrução, nunca fato que apodrece
Depende de: TG-06

### TG-13 — reviewers persistem achados no PR  ·  EARS: CTX-015
**Arquivos:** `src/github/sync/review.mjs`
- [ ] **Test:** achados assinados no PR (HEADER_RE); re-review lê rodada anterior; sem spam ao re-rodar
- [ ] **Impl:** review escreve via Context Layer; re-review carrega ciclos anteriores do packet
- [ ] **Review:** verdict/ciclo preservados; idempotente por ciclo
Depende de: TG-06, TG-07

---

## Definition of Done (feature)
- [ ] Todo requisito `CTX-001..015` coberto por teste
- [ ] `node --test` verde sem novas falhas
- [ ] Testes de caracterização antes de extrair (journal/review/context) — extração não muda comportamento
- [ ] `session-rehydrate` roda sem raspar stdout (prova viva do renderForRole)
- [ ] `status.md` atualizado e `decisions.md` registra concorrência (append vs CAS) e destino do namespace `ctx`

## Rastreabilidade TG → EARS → arquivos

| TG | EARS | Arquivos | Pronto p/ buildar |
|----|------|----------|-------------------|
| TG-01 | CTX-001, CTX-002 | `src/github/lib/markers.mjs` | ✅ agora |
| TG-02 | CTX-003..005 | `src/lib/context/packet.mjs` | 🔒 TG-01 |
| TG-03 | CTX-006 | `src/github/lib/journal.mjs` | 🔒 TG-01 |
| TG-04 | CTX-007 | `src/github/lib/context-read.mjs` | 🔒 TG-02 |
| TG-05 | CTX-008 | `src/lib/context/pointers.mjs` | 🔒 TG-02 |
| TG-06 | CTX-009 | `src/github/lib/context-write.mjs` | 🔒 TG-01, TG-03 |
| TG-07 | CTX-006, CTX-009 | `src/github/lib/context-write.mjs` | 🔒 TG-03, TG-04 |
| TG-08 | CTX-010 | `src/lib/context/render.mjs` | 🔒 TG-04 |
| TG-09 | CTX-011 | `src/lib/context/packet.mjs` | 🔒 TG-04 |
| TG-10 | CTX-012 | `hooks/session-rehydrate.mjs` | 🔒 TG-08 |
| TG-11 | CTX-013 | `src/github/check/context.mjs` | 🔒 TG-04, TG-08 |
| TG-12 | CTX-014 | `src/github/make/issues-from-spec.mjs` | 🔒 TG-06 |
| TG-13 | CTX-015 | `src/github/sync/review.mjs` | 🔒 TG-06, TG-07 |

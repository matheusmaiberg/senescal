---
feature: "context-layer"
type: status
title: "Context Layer — Status"
status: in-progress  # draft | not-started | in-progress | blocked | shipped | done
owner: "Matheus Maiberg"     # quem decide o que está bloqueado por decisão de negócio
updated: "2026-07-15" # YYYY-MM-DD (última edição)
created: "2026-07-13" # YYYY-MM-DD (não muda)
branch: "agent/context-layer"   # branch de trabalho
prefix: "CTX"   # prefixo EARS
depends_on: []       # wikilinks BASENAME: ["[[payments-production]]"] — NÃO use "[[.../status]]" (não resolve). Alimenta o graph.
required_by: []      # idem — quem espera por esta feature
aliases: ["context-layer-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Context Layer — STATUS (estado vivo)

## TL;DR
**Fase 1 (fundação tipada + gates de contrato) entregue e milestone #7 fechado.**
Fase 2 (escritores, renderer e cache) em progresso: TG-06 (`upsertContextComment`)
mergeada; faltam TG-07 (`editContext`), TG-08 (`renderForRole`) e TG-09 (cache do
packet). Fase 3 (clientes / dogfood) ainda não iniciada. Sem bloqueador: as três
tarefas restantes de f2 são independentes (deps já fechadas) e destravam os clientes
de f3.

## Feito ✅
### Fase 1 — Fundação tipada e gates de contrato (milestone #7 — fechado)
- [x] TG-01 — Marcador canônico único (`src/github/lib/markers.mjs`) — #46 · CTX-001, CTX-002
- [x] TG-02 — `ContextPacket`: proveniência + frescor + completude (`src/lib/context/packet.mjs`) — #47 · CTX-003, CTX-004, CTX-005
- [x] TG-03 — Contrato de concorrência de escrita: append-only + re-fetch (`src/github/lib/journal.mjs`) — #48 · CTX-006 · ver [[decisions]] D-01
- [x] TG-04 — `readContext` montagem degradável via `Promise.allSettled` (`src/github/lib/context-read.mjs`) — #49 · CTX-007
- [x] TG-05 — Validação de ponteiro (`src/lib/context/pointers.mjs`) — #50 · CTX-008
- [x] Env hierarchy — carregamento hierárquico de `.env` com rastreamento de origem — #80

### Fase 2 — Escritores, renderer e cache (milestone #8 — em progresso)
- [x] TG-06 — `upsertContextComment` idempotente (`src/github/lib/context-write.mjs`) — #51 · CTX-009 · ver [[decisions]] D-02 (namespace `ctx`)

## Em progresso 🔄
### Fase 2 (milestone #8) — 3 tarefas restantes, independentes entre si
- [~] TG-07 — `editContext(ref, mutator)` read-mutate-write sob o contrato do D-01 (`src/github/lib/context-write.mjs`) — #52 · CTX-006, CTX-009 · **próxima na fila**
- [ ] TG-08 — `renderForRole(packet, role)` escopado por papel reusando `personas` (`src/lib/context/render.mjs`) — #53 · CTX-010
- [ ] TG-09 — cache do packet por ref sobre `cache.mjs` existente (`src/lib/context/packet.mjs`, `src/lib/cache.mjs`) — #54 · CTX-011

## Falta ⏳
### Fase 3 — Clientes / dogfood (milestone #9 — não iniciada)
- [ ] TG-10 — `session-rehydrate` consome `renderForRole` em vez de raspar stdout — CTX-012 · depende de TG-08
- [ ] TG-11 — `check context` vira renderer fino sobre `readContext` + `renderForRole` — CTX-013 · depende de TG-04, TG-08
- [ ] TG-12 — `issues-from-spec` semeia briefing por sub-issue via `upsertContextComment` — CTX-014 · depende de TG-06
- [ ] TG-13 — reviewers persistem achados no PR via Context Layer — CTX-015 · depende de TG-06, TG-07

## Bloqueado 🚫
- (nenhum) — as tarefas de f2 têm todas as dependências fechadas.

## Dependências
- **Depende de (upstream):** nada externo. f2 depende internamente das fundações de f1 (todas mergeadas).
- **É dependência de (downstream):** os clientes de f3 (`session-rehydrate`, `check context`, `issues-from-spec`, `sync review`) consomem `readContext` + `renderForRole`.

## Como retomar (próximo passo concreto)
Orquestrar a fila de f2 pelo pipeline prismanage, em ordem: **#52 (TG-07) → #53 (TG-08) → #54 (TG-09)**.
```bash
prismanage github check queue --milestone 8      # confirma a próxima READY
prismanage github check playbook 52              # gate de executabilidade
```
Cada uma: worktree isolada → `github-implementor` (sonnet) → gates (`node --test`) → `pr-reviewer` (opus) → PR → `sync done`. Fechar milestone #8 quando as três mergearem.

## Verificação
- **f1:** cobertura EARS 8/8 (`prismanage github check ears --milestone 7` ✓, CTX-001→008); todas as sub-issues mergeadas com gates verdes; milestone #7 fechado.
- **decisions.md:** D-01 (concorrência append vs CAS) e D-02 (namespace `ctx`) registrados.
- **f2:** TG-06 mergeada (#51); TG-07/08/09 pendentes.

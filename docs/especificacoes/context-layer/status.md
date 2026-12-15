---
feature: "context-layer"
type: status
title: "Context Layer — Status"
status: in-progress  # draft | not-started | in-progress | blocked | shipped | done
owner: "Matheus Maiberg"     # quem decide o que está bloqueado por decisão de negócio
updated: \"2026-12-14" # YYYY-MM-DD (última edição)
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
**Fases 1 e 2 entregues (milestones #7 e #8 fechados).** Toda a fundação está mergeada:
marcador canônico, `ContextPacket`, contrato de concorrência D-01, `readContext`,
ponteiros, `upsertContextComment`/`editContext`, `renderForRole` e cache do packet
por ref. Fase 3 (clientes / dogfood, milestone #9) está **especificada e pronta para
implementar**: as 4 issues (#55–#58) têm playbook completo (gate `check playbook` ✓)
e NENHUMA está bloqueada — todas as dependências (#49, #51, #52, #53) fecharam com a f2.
**Reconciliado em 2026-12-14:** a Fase 3 segue não implementada neste repo — a TG-11 (#56, renderer fino em `check/context.mjs`) está ausente em `origin/master` e o journal da #56 registra apenas `ready` (2026-07-17). O próximo passo continua a fila do milestone #9 (#55–#58). Os checkboxes das Fases 1–2 no `tasks.md` foram atualizados para refletir a entrega.

## Feito ✅
### Fase 1 — Fundação tipada e gates de contrato (milestone #7 — fechado)
- [x] TG-01 — Marcador canônico único (`src/github/lib/markers.mjs`) — #46 · CTX-001, CTX-002
- [x] TG-02 — `ContextPacket`: proveniência + frescor + completude (`src/lib/context/packet.mjs`) — #47 · CTX-003, CTX-004, CTX-005
- [x] TG-03 — Contrato de concorrência de escrita: append-only + re-fetch (`src/github/lib/journal.mjs`) — #48 · CTX-006 · ver [[decisions]] D-01
- [x] TG-04 — `readContext` montagem degradável via `Promise.allSettled` (`src/github/lib/context-read.mjs`) — #49 · CTX-007
- [x] TG-05 — Validação de ponteiro (`src/lib/context/pointers.mjs`) — #50 · CTX-008
- [x] Env hierarchy — carregamento hierárquico de `.env` com rastreamento de origem — #80

### Fase 2 — Escritores, renderer e cache (milestone #8 — fechado, 7/7)
- [x] TG-06 — `upsertContextComment` idempotente (`src/github/lib/context-write.mjs`) — #51 · CTX-009 · ver [[decisions]] D-02 (namespace `ctx`)
- [x] TG-07 — `editContext(ref, section, mutator)` read-mutate-write sob o contrato D-01 (`src/github/lib/context-write.mjs`) — #52 · CTX-006, CTX-009
- [x] TG-08 — `renderForRole(packet, role, { actors, personas })` escopado por papel, registries injetados (`src/lib/context/render.mjs`) — #53 · CTX-010
- [x] TG-09 — cache do packet por ref (`memoizePacketByRef`, TTL 30s) sobre `cache.mjs` (`src/lib/context/packet.mjs`, `src/github/lib/context-read.mjs`) — #54 · CTX-011

## Em progresso 🔄
### Fase 3 — Clientes / dogfood (milestone #9) — **especificada, pronta para implementar**
Playbooks escritos e validados (`senescal github check playbook <n>` ✓ nas quatro):
- [ ] TG-11 — `check context` vira renderer fino (`--role`/`--issue` → `readContext` + `renderForRole`; fallback classic anotado) — **#56** · CTX-013 · deps #49, #53 (fechadas) · **implementar PRIMEIRO** (entrega o campo `rendered` que o hook consome)
- [ ] TG-10 — `session-rehydrate` troca a raspagem de 3 stdouts por UM comando (`check context --role <papel> --json`, campo `rendered` + fallback `message`) — **#55** · CTX-012 · deps #53 (fechada), #56 (nativa, promovida em 2026-07-17 — dependência funcional do campo `rendered`)
- [ ] TG-12 — `issues-from-spec` semeia briefing por sub-issue (seção `ctx briefing` via `upsertContextComment`; ponteiro+instrução, nunca fato) — **#57** · CTX-014 · dep #51 (fechada)
- [ ] TG-13 — reviewers persistem achados via Context Layer (`applyAnchoredWrite` extraído do context-write; fix D-01 do `--append`; re-review lê `packet.verdicts`; fix do `REVIEW_HEADER_RE` de cycle.mjs) — **#58** · CTX-015 · deps #51, #52 (fechadas)

## Falta ⏳
- Implementar/mergear as 4 issues acima (pipeline por issue: `sync start` → sonnet → `check gates` → opus → PR → `sync done`).
- Fechar o milestone #9 quando as quatro mergearem + `check ears --milestone 9` ✓.
- Pós-f3 (fora do milestone): avaliar registro em `decisions.md` caso a implementação da #58 revele decisão não-óbvia nova (o playbook já herda D-01/D-02).

## Bloqueado 🚫
- (nenhum bloqueio externo) — #56/#57/#58 estão READY na fila do milestone #9; #55 aguarda apenas a #56 (dependência funcional promovida a nativa).

## Dependências
- **Depende de (upstream):** nada externo. f3 consome apenas os módulos de f1/f2, todos mergeados (`readContext`, `renderForRole`, `upsertContextComment`, `editContext`).
- **É dependência de (downstream):** nada registrado — f3 é a última fase da spec.

## Como retomar (próximo passo concreto)
Orquestrar a fila do milestone #9. A ordem funcional está codificada nas dependências
nativas (a fila já a aponta sozinha):

1. **#56 (TG-11)** primeiro — entrega `check context --role/--issue` + campo `rendered`, que a #55 consome.
2. **#55 (TG-10)** em seguida (bloqueada pela #56 no grafo nativo desde 2026-07-17).
3. **#57 (TG-12)** e **#58 (TG-13)** em qualquer ordem, paralelizáveis entre si e com as demais
   (worktrees isoladas — os conjuntos de arquivos das 4 issues não se intersectam;
   atenção apenas: #58 altera `context-write.mjs` e `cycle.mjs`, #57 apenas os consome).

```bash
senescal github check queue --milestone 9      # confirma a próxima READY
senescal github check playbook 56              # gate de executabilidade (✓ em 2026-07-17)
```
Cada uma: worktree isolada → `github-implementor` (sonnet) → gates (`senescal github check gates <n>`) → `pr-reviewer` (opus) → PR → `sync done`. Fechar o milestone #9 quando as quatro mergearem.

## Verificação
- **f1:** cobertura EARS 8/8 (`senescal github check ears --milestone 7` ✓, CTX-001→008); milestone #7 fechado.
- **f2:** milestone #8 fechado 7/7 — #51 (TG-06), #52 (TG-07), #53 (TG-08), #54 (TG-09) mergeadas com gates verdes; código confirmado em master (`context-write.mjs` com `upsertContextComment`+`editContext`, `render.mjs`, `memoizePacketByRef` no `packet.mjs`/`context-read.mjs`).
- **f3 (estado atual):** `senescal github check playbook 55|56|57|58` ✓ (4/4, playbooks completos com gates); `senescal github check ears --milestone 9` deve apontar CTX-012..015 cobertos por #55–#58.
- **decisions.md:** D-01 (concorrência append vs CAS) e D-02 (namespace `ctx`) registrados; a #58 os herda explicitamente.

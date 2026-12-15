---
feature: "view-layer"
type: status
title: "View Layer — Status"
status: shipped  # draft | not-started | in-progress | blocked | shipped | done
owner: "Matheus Maiberg"     # quem decide o que está bloqueado por decisão de negócio
updated: "2026-12-15" # YYYY-MM-DD (última edição)
created: "2026-07-13" # YYYY-MM-DD (não muda)
branch: "agent/view-layer"   # branch de trabalho
prefix: "VIEW"   # prefixo EARS
depends_on: []       # wikilinks BASENAME: ["[[payments-production]]"] — NÃO use "[[.../status]]" (não resolve). Alimenta o graph.
required_by: []      # idem — quem espera por esta feature
aliases: ["view-layer-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# View Layer — STATUS (estado vivo)


## TL;DR
Fase 1 entregue (TG-01..TG-08): kit `#lib/view` (`tone`/`table`/`group`/`tree`/`badges`/`kv`/`progress` sobre `colors.mjs`) + 2 pilotos migrados + testes de render TTY/pipe + doc/guia em `packages/cli/docs/view-layer.md`. Novos plugins adotam o kit por esse guia. Fase 2 (descritor declarativo `view` + renderer central) fora de escopo — exige novo milestone. Reconciliado em 2026-12-15 (TG-08, #42).

## Feito ✅
- [x] Spec completa (prd/ears/tasks/tests/decisions/context/status) — VIEW-001..008, TG-01..TG-08
- [x] Milestone `view-layer/f1` (#6) criado (9 issues, 0/9) — histórico pré-entrega
- [x] TG-01..TG-04: `tone`/`makeTone` + seams `resolveUseColor`/`makePaint(s)` em `lib/colors.mjs`, e os componentes `table/group/tree/badges/kv/progress` em `lib/view.mjs`
- [x] TG-05: piloto `github check milestones` via `table`/`badges`/`progress` (`buildMilestoneLines`)
- [x] TG-06: piloto `senescal list` via `tree()` (`buildListLines`) — decisão tree-vs-group registrada em #40: só `tree()` (hierarquia de 3 níveis), sem `group()`
- [x] TG-07: testes de render TTY vs pipe vs snapshot — `test/view.test.mjs`, `view-tone`, `view-table`, `view-group-tree`, `view-badges-kv-progress`
- [x] TG-08: doc do contrato + guia de migração em `packages/cli/docs/view-layer.md` (`templates/specs/` não tocado — scaffold de specs dos consumidores, sem ponto natural de 1 linha)

## Em progresso 🔄
- [~] Nada em andamento — Fase 1 encerrada.

## Falta ⏳
- [ ] Registro da decisão Fase 1 vs Fase 2 em `decisions.md` (arquivo segue template; item da Definition of Done do `tasks.md` ainda aberto)
- [ ] Fase 2 (descritor declarativo `view` + renderer central) — backlog pós-f1, exige novo milestone

## Bloqueado 🚫
- (nada)

## Dependências
- **Depende de (upstream):** nenhuma — consome o `colors.mjs` existente.
- **É dependência de (downstream):** plugins com output tabular/árvore (pilotos TG-05/TG-06); a Fase 2 (descritor declarativo + renderer central) depende desta fase.

## Como retomar (próximo passo concreto)
Plugins novos (ou migração de existente) adotam o kit pelo guia em `packages/cli/docs/view-layer.md` §4 — builder puro exportado → compor → snapshot pipe travado em teste. Fase 2 só com milestone próprio.

## Verificação
Reconciliação de 2026-12-15: código conferido em `lib/view.mjs`/`lib/colors.mjs` e nos 2 pilotos; `senescal docs check conventions` verde (TG-08). Substitui a verificação de 2026-12-14 (`not-started`, `lib/view.mjs` ausente).


---
feature: "view-layer"
type: status
title: "View Layer — Status"
status: not-started  # draft | not-started | in-progress | blocked | shipped | done
owner: "Matheus Maiberg"     # quem decide o que está bloqueado por decisão de negócio
updated: \"2026-12-14" # YYYY-MM-DD (última edição)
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
Camada de apresentação reutilizável (`#lib/view`: `table/group/tree/badges/kv/progress` + tom semântico sobre `colors.mjs`) para os ~99 plugins pararem de reinventar formatação de output — desenho completo no `prd.md`. Spec completa (VIEW-001..008, TG-01..TG-08) e **nenhum código implementado**: o milestone `view-layer/f1` (#6) está 0/9. Sem decisão bloqueante (prd §6). Status preenchido na reconciliação de 2026-12-14 (o arquivo era o template do scaffold).

## Feito ✅
- [x] Spec completa (prd/ears/tasks/tests/decisions/context/status) — VIEW-001..008, TG-01..TG-08
- [x] Milestone `view-layer/f1` (#6) criado (9 issues, 0/9)

## Em progresso 🔄
- [~] Nada em andamento — próximo passo é a TG-01 (camada de tom semântico, VIEW-001).

## Falta ⏳
- [ ] TG-01..TG-08 — kit básico + 2 pilotos + testes de render TTY/pipe + doc · aditivo (detalhe no `tasks.md`)

## Bloqueado 🚫
- (nada)

## Dependências
- **Depende de (upstream):** nenhuma — consome o `colors.mjs` existente.
- **É dependência de (downstream):** plugins com output tabular/árvore (pilotos TG-05/TG-06); a Fase 2 (descritor declarativo + renderer central) depende desta fase.

## Como retomar (próximo passo concreto)
Pegar a fila do milestone #6 (`senescal github check queue`) e implementar a TG-01 em worktree isolada (`senescal agent sync start`).

## Verificação
`lib/view.mjs` ausente em `origin/master` (conferido em 2026-12-14) — `not-started` confirmado. `senescal docs check conventions` e `docs check prds` verdes após a reconciliação.


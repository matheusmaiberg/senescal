---
feature: "sync-fluxo-fixes"
type: tasks
title: "Sync Fluxo Fixes — Tasks"
status: in-progress
updated: "2026-07-15"
created: "2026-07-15"
prefix: "SYN"
aliases: ["sync-fluxo-fixes-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — Sync Fluxo Fixes

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

## CASOS (implementados)

### TG-01 — Helpers de lib (fundação)
**Arquivos:** `lib/milestones.mjs`, `lib/sync-helpers.mjs`, `lib/specs.mjs`
- [x] `setMilestone` canônico (REST); `setIssueMilestone` vira wrapper
- [x] `parseFrontmatter` exportada de `specs.mjs`
- [x] `parseTasksForPR` movido para `sync-helpers.mjs`
- [x] `choosePRMilestone` (CASO 2) e `classifyPRAction` (CASO 4) — pure

### TG-02 — CASO 2+3+6 em sync/pr.mjs
- [x] CASO 2: `choosePRMilestone` (meta ?? ativo)
- [x] CASO 3: `setMilestone` REST (evita Projects classic)
- [x] CASO 6: `--body-file` preserva body custom

### TG-03 — CASO 1: sync/spec-pr.mjs
- [x] PR de spec sem issue dona; não move board

### TG-04 — CASO 4: sync/done.mjs aceita MERGED
- [x] busca aceita `#N` / merged / branch; `classifyPRAction` bifurca merge|reconcile

### TG-05 — CASO 5: sync/reconcile.mjs + reconcileMergedPR
- [x] `reconcileMergedPR` extraído de `done.mjs`; plugin varre PRs merged

## Definition of Done (feature)
- [x] Pure functions cobertas por teste unitário (717/717 verde)
- [x] Suíte de testes verde · sem regressão
- [x] Dry-runs validados em campo (spec-pr, done #83 merged, reconcile)
- [x] `prismanage check content` ok · lint limpo

## Rastreabilidade TG → arquivos

| TG | CASO | Arquivos |
|----|------|----------|
| TG-01 | 2,3,4 (fundação) | lib/{milestones,sync-helpers,specs}.mjs |
| TG-02 | 2,3,6 | sync/pr.mjs |
| TG-03 | 1 | sync/spec-pr.mjs |
| TG-04 | 4 | sync/done.mjs |
| TG-05 | 5 | sync/reconcile.mjs, lib/reconcile.mjs |

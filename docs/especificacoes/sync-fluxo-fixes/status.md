---
feature: "sync-fluxo-fixes"
type: status
title: "Sync Fluxo Fixes — Status"
status: shipped  # draft | not-started | in-progress | blocked | shipped | done
owner: "Matheus Maiberg"     # quem decide o que está bloqueado por decisão de negócio
updated: \"2026-12-14" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
branch: "agent/sff-specs"   # branch de trabalho (specs); impl por issue: <tipo>/issue-<N>
prefix: "SFF"   # prefixo EARS
depends_on: []
required_by: []
aliases: ["sync-fluxo-fixes-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Sync Fluxo Fixes — STATUS (estado vivo)

## TL;DR
FASE 0 (6 CASOS do fluxo sync) shipped em 2026-07-15. Spec reestruturada em
2026-07-17 para cobrir o inventário consolidado (TEMAS 1-9 + L1-L7): FASE 1
(integridade de estado e fluxo) especificada com issues-playbook no milestone
`sync-fluxo-fixes/f1`; FASES 2-3 aguardam a f1.
**FASE 1 shipped:** o milestone `sync-fluxo-fixes/f1` (#18) foi fechado 11/11 e as TG-06..TG-09 mergearam via issues #161–#164 (2026-07-17/19). As FASES 2–3 (TG-10..TG-19) nunca viraram issues: ficam como backlog pós-f1 e exigem novo milestone. Reconciliado em 2026-12-14.

## Feito ✅
- [x] FASE 0 — TG-01..TG-05 (6 CASOS) — PR único `worktree-sync-fluxo-fixes`, 717 testes verdes (2026-07-15)
- [x] Spec reescrita: prd/ears(SFF)/tasks(FASES 0-3)/decisions(D-01..D-07)/context — 2026-07-17
- [x] FASE 1 — TG-06..TG-09 via #161–#164; milestone f1 (#18) fechado 11/11 (2026-07-19)

## Em progresso 🔄
- [x] FASE 1 — entregue (milestone #18 fechado)
- [ ] FASES 2–3 — backlog pós-f1; especificar as issues em novo milestone quando priorizadas

## Falta ⏳
- (nada na f1)
- [ ] FASE 2 (TG-10..TG-15) e FASE 3 (TG-16..TG-19) — especificar quando houver novo milestone

## Bloqueado 🚫
- (nada)

## Dependências
- **Depende de (upstream):** nenhuma feature externa
- **É dependência de (downstream):** todo o fluxo de orquestração multi-agente (a confiabilidade do pipeline é pré-condição dos demais milestones abertos)

## Como retomar (próximo passo concreto)
Nenhum passo pendente na f1. Para retomar as FASES 2–3: criar novo milestone a partir deste PRD (`github make milestone-from-spec`) e especificar as issues TG-10..TG-19.

## Verificação
Suíte: `cd packages/cli && node --test` (verde na base). Gates por issue no
bloco ```gates de cada uma (`senescal github check gates <n>`).

---
feature: "sync-fluxo-fixes"
type: status
title: "Sync Fluxo Fixes — Status"
status: in-progress  # draft | not-started | in-progress | blocked | shipped | done
owner: "Matheus Maiberg"     # quem decide o que está bloqueado por decisão de negócio
updated: "2026-07-17" # YYYY-MM-DD (última edição)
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

## Feito ✅
- [x] FASE 0 — TG-01..TG-05 (6 CASOS) — PR único `worktree-sync-fluxo-fixes`, 717 testes verdes (2026-07-15)
- [x] Spec reescrita: prd/ears(SFF)/tasks(FASES 0-3)/decisions(D-01..D-07)/context — 2026-07-17

## Em progresso 🔄
- [~] FASE 1 — issues-playbook criadas no milestone `sync-fluxo-fixes/f1`; aguardando implementação (github-implementor) na ordem da fila

## Falta ⏳
- [ ] TG-06 — estado canônico nos checks · afeta prod (check/sync core)
- [ ] TG-07 — reconcile determinístico · afeta prod (fechamento de issues)
- [ ] TG-08 — precisão dos 4 hooks (template) · exige re-hidratação `setup run claude --overwrite`
- [ ] TG-09 — sync start worktree-first · depende de TG-06
- [ ] FASE 2 (TG-10..15) e FASE 3 (TG-16..19) — especificar issues quando a f1 fechar

## Bloqueado 🚫
- (nada)

## Dependências
- **Depende de (upstream):** nenhuma feature externa
- **É dependência de (downstream):** todo o fluxo de orquestração multi-agente (a confiabilidade do pipeline é pré-condição dos demais milestones abertos)

## Como retomar (próximo passo concreto)
`prismanage github check queue --milestone <n do f1>` e seguir o `→ próximo:`.
Ordem: TG-06 ∥ TG-07 ∥ TG-08 em paralelo (worktrees isoladas); TG-09 após TG-06.
Hooks (TG-08): corrigir SEMPRE no template `packages/cli/templates/claude/hooks/`.

## Verificação
Suíte: `cd packages/cli && node --test` (verde na base). Gates por issue no
bloco ```gates de cada uma (`prismanage github check gates <n>`).

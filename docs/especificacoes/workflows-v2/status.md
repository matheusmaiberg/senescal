---
feature: "workflows-v2"
type: status
title: "Workflows determinísticos v2 — Status"
status: in-progress
owner: "matheusmaiberg"
updated: "2026-08-02"
created: "2026-08-01"
branch: "i358-f4-doc-documentar-recipes-workflows"
prefix: "WFV2"
issue: "348"
milestone: "workflows-deterministicos-v2"
depends_on: []
required_by: []
aliases: ["workflows-v2-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Workflows determinísticos v2 — STATUS (estado vivo)

## TL;DR

Migração dos workflows do prismanage pra arquitetura determinística (lib
compartilhada + instructions em .md + personas + recipes). **F0-F2 e F2-doc
completas** (9/12 fases). **F3-doc em PR** (#390). **F4-doc em andamento** —
contrato de recipes documentado em `arquitetura.md`. **F3, F4, F5 (código)**
pendentes.

## Feito ✅
- [x] **F0** (#349) — Mapeamento de migração (14 instructions, 8 schemas, 5 workflows)
- [x] **F0-doc** (#350) — Documentação do mapeamento
- [x] **F1** (#351) — Migração dos workflows pra `lib/` (zero inline)
- [x] **F1-doc** (#352) — Documentação da migração
- [x] **F2** (#353) — Reorganização de instructions em subpastas por ação
- [x] **F2-doc** (#354) — Documentação da reorganização + núcleo da spec (PR #389 merged)

## Em progresso 🔄
- [~] **F3-doc** (#356) — Contrato de personas · PR #390 aberto
- [~] **F4-doc** (#358) — Contrato de recipes documentado em `arquitetura.md` · aguardando PR

## Falta ⏳
- [ ] **F3** (#355) — Personas com extends (`.claude/personas/_base/` + concretas)
- [ ] **F3-doc** (#356) — Documentação de personas
- [ ] **F4** (#357) — Recipes (workflows atômicos + compostos)
- [ ] **F4-doc** (#358) — Documentação de recipes
- [ ] **F5** (#359) — Cleanup final (validação cross-repo)
- [ ] **F5-doc** (#360) — Documentação de cleanup + migration guide

## Bloqueado 🚫

Nenhum bloqueio ativo.

## Dependências
- **Depende de (upstream):** nenhuma (milestone raiz)
- **É dependência de (downstream):** milestones futuros que consumirem a nova
  arquitetura de workflows (ex.: agent-comms/f2)

## Como retomar (próximo passo concreto)

1. Merge do PR #390 (F3-doc)
2. Merge do PR da F4-doc (#358)
3. Completar playbook da #355 (F3 — personas) — depende de #64 (OPEN)
4. Iniciar F3 na worktree

## Verificação

- `cd .claude/workflows && node --test __tests__/` — 5 suítes verdes
- `tsc --noEmit` — N/A (JS puro)
- `prismanage docs check conventions` — sem violações (após este PR)

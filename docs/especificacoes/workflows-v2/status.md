---
feature: "workflows-v2"
type: status
title: "Workflows determinísticos v2 — Status"
status: in-progress
owner: "matheusmaiberg"
updated: "2026-08-02"
created: "2026-08-01"
branch: "i360-f5-doc-documentar-cleanup-final"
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
compartilhada + instructions em .md + personas + recipes). **F0-F4-doc
completas** (10/12 fases). **F5-doc em andamento** — cleanup documentado em
`arquitetura.md` + `migration-guide.md` criado. **F3, F4, F5 (código)**
pendentes.

## Feito ✅
- [x] **F0** (#349) — Mapeamento de migração (14 instructions, 8 schemas, 5 workflows)
- [x] **F0-doc** (#350) — Documentação do mapeamento
- [x] **F1** (#351) — Migração dos workflows pra `lib/` (zero inline)
- [x] **F1-doc** (#352) — Documentação da migração
- [x] **F2** (#353) — Reorganização de instructions em subpastas por ação
- [x] **F2-doc** (#354) — Documentação da reorganização + núcleo da spec (PR #389)
- [x] **F3-doc** (#356) — Contrato de personas documentado em `arquitetura.md` (PR #390)
- [x] **F4-doc** (#358) — Contrato de recipes documentado em `arquitetura.md` (PR #391)

## Em progresso 🔄
- [~] **F5-doc** (#360) — Cleanup documentado em `arquitetura.md` + `migration-guide.md` criado

## Falta ⏳
- [ ] **F3** (#355) — Personas com extends (`.claude/personas/_base/` + concretas)
- [ ] **F4** (#357) — Recipes (workflows atômicos + compostos)
- [ ] **F5** (#359) — Cleanup final (validação cross-repo)

## Bloqueado 🚫

Nenhum bloqueio ativo.

## Dependências
- **Depende de (upstream):** nenhuma (milestone raiz)
- **É dependência de (downstream):** milestones futuros que consumirem a nova
  arquitetura de workflows (ex.: agent-comms/f2)

## Como retomar (próximo passo concreto)

1. Merge do PR da F5-doc (#360)
2. Completar playbook da #355 (F3 — personas) — depende de #64 (OPEN)
3. Iniciar F3 na worktree

## Verificação

- `cd .claude/workflows && node --test __tests__/` — 5 suítes verdes
- `tsc --noEmit` — N/A (JS puro)
- `prismanage docs check conventions` — sem violações
- `test -f docs/especificacoes/workflows-v2/migration-guide.md` — arquivo existe

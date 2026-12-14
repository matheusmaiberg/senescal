---
feature: "workflows-v2"
type: status
title: "Workflows determinísticos v2 — Status"
status: in-progress
owner: "matheusmaiberg"
updated: \"2026-12-14"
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
Migração dos workflows do senescal pra arquitetura determinística (lib compartilhada + instructions em .md + personas + recipes). **F0–F2, F0-doc–F5-doc, F3 e F4 entregues:** personas com extends (PR #396, 2026-08-03) e recipes (PR #394, 2026-08-02) mergearam; a F5-doc também (#392). **Resta a F5 (código)** — cleanup final + validação cross-repo (#359, playbook incompleto) e o fechamento do guarda-chuva #348. Milestone #29: 26/28. Reconciliado em 2026-12-14.

## Feito ✅
- [x] **F0** (#349) — Mapeamento de migração (14 instructions, 8 schemas, 5 workflows)
- [x] **F0-doc** (#350) — Documentação do mapeamento
- [x] **F1** (#351) — Migração dos workflows pra `lib/` (zero inline)
- [x] **F1-doc** (#352) — Documentação da migração
- [x] **F2** (#353) — Reorganização de instructions em subpastas por ação
- [x] **F2-doc** (#354) — Documentação da reorganização + núcleo da spec (PR #389)
- [x] **F3-doc** (#356) — Contrato de personas documentado em `arquitetura.md` (PR #390)
- [x] **F4-doc** (#358) — Contrato de recipes documentado em `arquitetura.md` (PR #391)
- [x] **F3** (#355) — Personas com extends (PR #396)
- [x] **F4** (#357) — Recipes: workflows compostos importam atômicos (PR #394)
- [x] **F5-doc** (#360) — Cleanup documentado em `arquitetura.md` + `migration-guide.md` (PR #392)

## Em progresso 🔄
- [~] **F5-doc** (#360) — Cleanup documentado em `arquitetura.md` + `migration-guide.md` criado

## Falta ⏳
- [ ] **F5** (#359) — Cleanup final (validação cross-repo) · playbook incompleto — é o próximo da fila
- [ ] Fechar o guarda-chuva #348 após o merge da #359

## Bloqueado 🚫

Nenhum bloqueio ativo.

## Dependências
- **Depende de (upstream):** nenhuma (milestone raiz)
- **É dependência de (downstream):** milestones futuros que consumirem a nova
  arquitetura de workflows (ex.: agent-comms/f2)

## Como retomar (próximo passo concreto)
1. Completar o playbook da #359 (F5 — cleanup final + validação cross-repo).
2. Implementar em worktree isolada, gates da issue, PR.
3. Mergear (com confirmação humana) e fechar o guarda-chuva #348 — o milestone #29 fecha 28/28.

## Verificação

- `cd .claude/workflows && node --test __tests__/` — 5 suítes verdes
- `tsc --noEmit` — N/A (JS puro)
- `senescal docs check conventions` — sem violações
- `test -f docs/especificacoes/workflows-v2/migration-guide.md` — arquivo existe

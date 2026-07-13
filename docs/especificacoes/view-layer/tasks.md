---
feature: "view-layer"
type: tasks
title: "View Layer — Tasks"
status: draft
updated: "2026-07-13"
created: "2026-07-13"
prefix: "VIEW"
aliases: ["view-layer-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — View Layer

Plano de implementação em **grupos de tarefa (TG)**, em ordem de dependência, cada um mapeado a IDs `VIEW-NNN` do [ears.md](ears.md).

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## Pré-requisitos / correções de spec
<!-- Nenhum bloqueador. Fase additiva. -->

## FASE 1 — Kit de apresentação (componentes retrocompatíveis)

### TG-01 — Camada de tom semântico  ·  EARS: VIEW-001
**Arquivos:** `src/lib/colors.mjs`, `src/lib/view.mjs`
- [ ] **Test:** tom resolve para cor em TTY e string crua fora de TTY / `NO_COLOR`
- [ ] **Impl:** `tone.danger/warn/ok/muted/accent` sobre os paints do colors.mjs
- [ ] **Review:** nenhum plugin importa `red/yellow` cru depois

### TG-02 — Componente table()  ·  EARS: VIEW-004
**Arquivos:** `src/lib/view.mjs`
- [ ] **Test:** alinhamento por largura máxima + truncamento na largura do terminal
- [ ] **Impl:** `table(cols, rows, opts)` retornando `string[]`
- [ ] **Review:** pipe (não-TTY) sai sem ANSI
Depende de: TG-01

### TG-03 — Componentes group() + tree()  ·  EARS: VIEW-005, VIEW-006
**Arquivos:** `src/lib/view.mjs`
- [ ] **Test:** group agrupa por chave; tree usa `├─/└─` em TTY e indent fora
- [ ] **Impl:** `group(items, keyFn)` e `tree(nodes)`
- [ ] **Review:** conectores degradam para indentação simples em pipe
Depende de: TG-01

### TG-04 — Componentes badges() · kv() · progress()  ·  EARS: VIEW-007
**Arquivos:** `src/lib/view.mjs`
- [ ] **Test:** badges com tom; kv alinha chaves; progress mostra `x% (c/t)`
- [ ] **Impl:** os três componentes retornando `string[]`
- [ ] **Review:** progress vira barra só em TTY
Depende de: TG-01

### TG-05 — Piloto: github check milestones → table()  ·  EARS: VIEW-008
**Arquivos:** `src/github/check/milestones.mjs`
- [ ] **Test:** snapshot plano igual ao output atual
- [ ] **Impl:** migrar o desenho inline para `table()` + `badges()` + `progress()`
- [ ] **Review:** `--json` continua retornando o dado estruturado
Depende de: TG-02, TG-04

### TG-06 — Piloto: prismanage list → group() + tree()  ·  EARS: VIEW-008
**Arquivos:** `src/_engine/list.mjs`
- [ ] **Test:** snapshot plano do agrupamento por namespace
- [ ] **Impl:** migrar o agrupamento por categoria para `group()` + `tree()`
- [ ] **Review:** `load_error` continua sinalizado
Depende de: TG-03

### TG-07 — Testes de render (TTY vs pipe vs snapshot)  ·  EARS: VIEW-002, VIEW-003
**Arquivos:** `test/view.test.mjs`
- [ ] **Test:** força TTY on/off e `NO_COLOR`; valida ausência de ANSI em pipe
- [ ] **Impl:** helpers de teste + snapshots dos pilotos
- [ ] **Review:** cobre `--json` ignorando a view
Depende de: TG-05, TG-06

### TG-08 — Doc do contrato view + guia de migração
**Arquivos:** `packages/cli/docs/`, `templates/specs/`
- [ ] **Test:** —
- [ ] **Impl:** documenta assinaturas dos componentes + como migrar um plugin
- [ ] **Review:** exemplo antes/depois de um plugin
Depende de: TG-05, TG-06

---

## Definition of Done (feature)
- [ ] Todo requisito `VIEW-001..008` coberto por teste
- [ ] `node --test` verde (sem novas falhas além das pré-existentes de deps)
- [ ] 2 pilotos migrados com output funcionalmente equivalente (snapshot)
- [ ] `status.md` atualizado e `decisions.md` registra a escolha Fase 1 vs Fase 2

## Rastreabilidade TG → EARS → arquivos

| TG | EARS | Arquivos | Pronto p/ buildar |
|----|------|----------|-------------------|
| TG-01 | VIEW-001 | `src/lib/colors.mjs`, `src/lib/view.mjs` | ✅ agora |
| TG-02 | VIEW-004 | `src/lib/view.mjs` | 🔒 TG-01 |
| TG-03 | VIEW-005, VIEW-006 | `src/lib/view.mjs` | 🔒 TG-01 |
| TG-04 | VIEW-007 | `src/lib/view.mjs` | 🔒 TG-01 |
| TG-05 | VIEW-008 | `src/github/check/milestones.mjs` | 🔒 TG-02, TG-04 |
| TG-06 | VIEW-008 | `src/_engine/list.mjs` | 🔒 TG-03 |
| TG-07 | VIEW-002, VIEW-003 | `test/view.test.mjs` | 🔒 TG-05, TG-06 |
| TG-08 | — | `docs/`, `templates/specs/` | 🔒 TG-05, TG-06 |

---
feature: "workflows-v2"
type: tasks
title: "Workflows determinísticos v2 — Tasks"
status: in-progress
updated: "2026-08-02"
created: "2026-08-01"
prefix: "WFV2"
aliases: ["workflows-v2-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — Workflows determinísticos v2

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

## Modelo de execução — waves por grupo de tarefa

Cada **TG** passa por 3 waves antes do próximo começar:
1. **Wave 1 — Teste:** escreve os testes a partir do EARS; devem falhar (impl ausente).
2. **Wave 2 — Implementação:** lê os testes + spec, implementa, roda testes até verde.
3. **Wave 3 — Revisão:** revisa o diff do grupo; corrige bloqueadores e re-roda.

Cada TG mapeia para uma issue GitHub (F0-F5) no milestone #29.

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## TG-01 — Mapeamento de migração (F0) · EARS: WFV2-001..017
**Arquivos:** `docs/milestones/workflows-v2-migration-map.md`
- [x] **Impl:** Inventariar 14 instructions, 8 schemas, 5 workflows, 6 agents
- [x] **Impl:** Montar tabela de duplicações (28+ entradas)
- [x] **Impl:** Definir ordem de migração (F1-F5)
- Issue: #349 · ✅

## TG-02 — Documentar mapeamento (F0-doc) · EARS: WFV2-001..004
**Arquivos:** `docs/especificacoes/workflows-v2/arquitetura.md`
- [x] **Impl:** Escrever Seção 1 (visão geral) e Seção 2 (arquitetura implementada)
- Issue: #350 · ✅

## TG-03 — Migrar workflows pra lib (F1) · EARS: WFV2-001..010
**Arquivos:** `.claude/workflows/lib/schemas.mjs`, `instructions.mjs`, `cli.mjs`,
`packet.mjs`, `parsers.mjs`, `template.mjs`, `.claude/workflows/*.mjs`
- [x] **Test:** Snapshot tests pra instructions (`__tests__/instructions.test.mjs`)
- [x] **Test:** Testes de schema (`__tests__/schemas.test.mjs`)
- [x] **Test:** Testes de parsers (`__tests__/parsers.test.mjs`)
- [x] **Impl:** Criar `lib/schemas.mjs` com schemas canônicos + `extendSchema` + `classifySchema`
- [x] **Impl:** Criar `lib/instructions.mjs` com loader recursivo + cache
- [x] **Impl:** Criar `lib/template.mjs` (renderTemplate)
- [x] **Impl:** Migrar 5 workflows pra consumir lib (zero inline)
- [x] **Review:** `node --test` verde, sem schemas/prompts inline
- Issue: #351 · ✅

## TG-04 — Documentar migração (F1-doc) · EARS: WFV2-001..010
**Arquivos:** `docs/especificacoes/workflows-v2/arquitetura.md`
- [x] **Impl:** Expandir Seção 2 com APIs completas (schemas, instructions, helpers)
- [x] **Impl:** Diagrama de dependências
- Issue: #352 · ✅

## TG-05 — Reorganizar instructions em subpastas (F2) · EARS: WFV2-011..012
**Arquivos:** `.claude/instructions/<categoria>/*.md`
- [x] **Impl:** Mover 14 .md de `.claude/instructions/` (flat) para subpastas
  (classify/, implement/, plan/, review/)
- [x] **Impl:** Validar que loader recursivo ainda resolve por nome
- Issue: #353 · ✅

## TG-06 — Documentar reorganização (F2-doc) · EARS: WFV2-011..012
**Arquivos:** `docs/especificacoes/workflows-v2/arquitetura.md`
- [x] **Impl:** Adicionar seção "Instructions — organização por subpastas (pós-F2)"
- [x] **Impl:** Registry completo das 14 instructions com frontmatter schema
- [x] **Impl:** Atualizar diagrama de dependências
- Issue: #354 · ✅

## TG-07 — Personas com extends (F3) · EARS: WFV2-013..014
**Arquivos:** `.claude/personas/`, `.claude/workflows/lib/personas.mjs`
- [x] **Impl:** Criar `_base/default.md` (persona canônica)
- [x] **Impl:** Criar personas concretas por papel (`implementor/`, `reviewer/`, `planner/`)
- [x] **Impl:** Criar `lib/personas.mjs` com `resolvePersona()` + herança rasa
- [x] **Impl:** Integração: `personaPreamble` nas instructions de implementor/reviewer
- Issue: #355 · ⏳ (depende de #64)

## TG-08 — Documentar personas (F3-doc) · EARS: WFV2-013..014
**Arquivos:** `docs/especificacoes/workflows-v2/arquitetura.md`
- [x] **Impl:** Seção "Personas — identidade com herança (pós-F3)"
- [x] **Impl:** ADR de dupla fonte (agents vs personas)
- Issue: #356 · ✅

## TG-09 — Recipes (F4) · EARS: WFV2-015..016
**Arquivos:** `.claude/workflows/atomic/`, `.claude/workflows/recipes/`,
`lib/recipe.mjs`
- [x] **Impl:** Decompor 5 workflows atuais em atômicos (execute, review, plan, classify)
- [x] **Impl:** Criar `lib/recipe.mjs` com `compose()`
- [x] **Impl:** Reescrever workflows existentes como recipes (composição de atômicos)
- Issue: #357 · ⏳

## TG-10 — Documentar recipes (F4-doc) · EARS: WFV2-015..016
**Arquivos:** `docs/especificacoes/workflows-v2/arquitetura.md`
- [x] **Impl:** Seção "Recipes — composição de atômicos (pós-F4)"
- Issue: #358 · ✅

## TG-11 — Cleanup final (F5) · EARS: WFV2-017
**Arquivos:** cross-repo
- [x] **Impl:** Script de validação: zero schemas/prompts/personas órfãos ou duplicados
- [x] **Impl:** Remover `.claude/agents/` redundantes (se houver)
- [x] **Impl:** Validar cross-repo (templates vs instalados)
- Issue: #359 · ⏳

## TG-12 — Documentar cleanup + migration guide (F5-doc) · EARS: WFV2-017
**Arquivos:** `docs/especificacoes/workflows-v2/arquitetura.md`,
`docs/especificacoes/workflows-v2/migration-guide.md`
- [x] **Impl:** Remover referências a `.claude/agents/` nos docs
- [x] **Impl:** Migration guide pra outros repos
- [x] **Impl:** Seção F5 em `arquitetura.md` (cleanup final — contrato)
- [x] **Impl:** `migration-guide.md` criado (pré-requisitos + 6 passos + troubleshooting)
- Issue: #360 · 🔄

---

## Definition of Done (feature)
- [ ] Todo requisito WFV2-NNN do ears.md coberto por teste ou validação
- [ ] Suíte de testes verde (`node --test` em `.claude/workflows/__tests__/`)
- [ ] `status.md` atualizado e `decisions.md` registra as decisões tomadas
- [ ] Migration guide publicado em `docs/especificacoes/workflows-v2/migration-guide.md`

## Rastreabilidade TG → EARS → issues

| TG | EARS | Issue | Status |
|----|------|-------|--------|
| TG-01 | WFV2-001..017 | #349 | ✅ |
| TG-02 | WFV2-001..004 | #350 | ✅ |
| TG-03 | WFV2-001..010 | #351 | ✅ |
| TG-04 | WFV2-001..010 | #352 | ✅ |
| TG-05 | WFV2-011..012 | #353 | ✅ |
| TG-06 | WFV2-011..012 | #354 | ✅ |
| TG-07 | WFV2-013..014 | #355 | ⏳ |
| TG-08 | WFV2-013..014 | #356 | ✅ |
| TG-09 | WFV2-015..016 | #357 | ⏳ |
| TG-10 | WFV2-015..016 | #358 | ✅ |
| TG-11 | WFV2-017 | #359 | ⏳ |
| TG-12 | WFV2-017 | #360 | 🔄 |

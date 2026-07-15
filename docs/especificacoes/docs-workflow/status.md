---
feature: "docs-workflow"
type: status
title: "Docs Workflow — Status"
status: in-progress
owner: "Matheus Maiberg"
updated: "2026-07-15"
created: "2026-07-15"
branch: "agent/docs-workflow"
prefix: "DOC"
issue: 85
pr: 102
milestone: "docs-workflow/f1"
labels: ["spec", "docs-workflow"]
depends_on: []
required_by: []
aliases: ["docs-workflow-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Docs Workflow — STATUS (estado vivo)

## TL;DR

Fases 1–4 implementadas na branch `agent/docs-workflow`, em [PR #102](https://github.com/matheusmaiberg/prismanage.ai/pull/102). Gating local, spec bootstrap, integração specs↔GitHub e gates de merge (`agent sync finish` e `github sync done`) estão funcionando.

## Feito ✅
- [x] Criar spec `docs/especificacoes/docs-workflow/` — `prd.md` preenchido com problema, solução, fases e riscos.
- [x] Preencher `ears.md` com 18 requisitos numerados (DOC-001..DOC-018).
- [x] Preencher `tasks.md` com 14 TGs organizados por fase.
- [x] Preencher `decisions.md` com 4 decisões arquiteturais iniciais.
- [x] Preencher `context.md` e `tests.md`.
- [x] Criar milestone [#12 docs-workflow/f1](https://github.com/matheusmaiberg/prismanage.ai/milestone/12).
- [x] Criar [issue pai #85](https://github.com/matheusmaiberg/prismanage.ai/issues/85) e 14 sub-issues (#86..#99).
- [x] **TG-01 (#86):** severidade diferenciada em `docs check conventions`.
- [x] **TG-02 (#87):** `pre-commit` bloqueia em `error` e avisa em `warn`.
- [x] **TG-03 (#88):** `docs check prds` no `pre-push`.
- [x] **TG-04 (#89):** `--feature` em `agent sync start` scaffola/valida spec.
- [x] **TG-05 (#90):** `issue`/`milestone` no `status.md` + `issues-from-spec` escreve de volta.
- [x] **TG-06 (#91):** checklist da spec no body do PR.
- [x] **TG-07 (#92):** `sync deps --from-specs` sincroniza depends_on/required_by com GitHub.
- [x] **TG-08 (#93):** `docs check conventions` em `agent sync finish`.
- [x] **TG-09 (#94):** docs gate check em `github sync done`.

## Em progresso 🔄
- [ ] [PR #102](https://github.com/matheusmaiberg/prismanage.ai/pull/102) em review (Fases 1–4).

## Falta ⏳
- [ ] Implementar TG-10 a TG-14 conforme prioridade definida em [tasks.md](tasks.md).

## Bloqueado 🚫
- Nenhum bloqueador.

## Dependências
- **Depende de (upstream):** nenhuma.
- **É dependência de (downstream):** nenhuma.

## Como retomar (próximo passo concreto)
1. Pegar a issue #86 (TG-01 — severidade diferenciada em conventions) e implementar.
2. Seguir a ordem de prioridade em [tasks.md](tasks.md): Fase 1 → Fase 2 → Fase 3 → Fase 4 → Fase 5 → Fase 6.

## Verificação
- `prismanage docs check conventions` passa limpo.
- `prismanage docs check prds` passa limpo.
- Milestone #12 ativo em `.milestone-active.json`.

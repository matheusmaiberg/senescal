---
feature: "docs-workflow"
type: status
title: "Docs Workflow — Status"
status: in-progress
owner: "Matheus Maiberg"
updated: \"2026-12-14"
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

Fases 1–4 implementadas na branch `agent/docs-workflow`, mergeadas via [PR #102](https://github.com/matheusmaiberg/senescal/pull/102). Correções pós-merge da Fase 4 (fechamento de sub-issues e sync local opcional em worktree) foram aplicadas e fazem parte da pavimentação da Fase 6/TG-14 (GitHub Project opcional + robustez em worktree).
**Reconciliado em 2026-12-14:** TG-10 entregue (`.github/workflows/docs-gate.yml` em master). A TG-11 (auditoria semanal `docs-audit`) foi entregue em 2026-07-15 e o workflow foi desativado em 2026-08-05 (`d1f05d2`, motivo não registrado no commit) — decisão pendente entre reativar ou aposentar a TG-11. TG-12..TG-14 seguem pendentes.

## Feito ✅
- [x] Criar spec `docs/especificacoes/docs-workflow/` — `prd.md` preenchido com problema, solução, fases e riscos.
- [x] Preencher `ears.md` com 18 requisitos numerados (DOC-001..DOC-018).
- [x] Preencher `tasks.md` com 14 TGs organizados por fase.
- [x] Preencher `decisions.md` com 4 decisões arquiteturais iniciais.
- [x] Preencher `context.md` e `tests.md`.
- [x] Criar milestone [#12 docs-workflow/f1](https://github.com/matheusmaiberg/senescal/milestone/12).
- [x] Criar [issue pai #85](https://github.com/matheusmaiberg/senescal/issues/85) e 14 sub-issues (#86..#99).
- [x] **TG-01 (#86):** severidade diferenciada em `docs check conventions`.
- [x] **TG-02 (#87):** `pre-commit` bloqueia em `error` e avisa em `warn`.
- [x] **TG-03 (#88):** `docs check prds` no `pre-push`.
- [x] **TG-04 (#89):** `--feature` em `agent sync start` scaffola/valida spec.
- [x] **TG-05 (#90):** `issue`/`milestone` no `status.md` + `issues-from-spec` escreve de volta.
- [x] **TG-06 (#91):** checklist da spec no body do PR.
- [x] **TG-07 (#92):** `sync deps --from-specs` sincroniza depends_on/required_by com GitHub.
- [x] **TG-08 (#93):** `docs check conventions` em `agent sync finish`.
- [x] **TG-09 (#94):** docs gate check em `github sync done`.
- [x] **Correção pós-merge TG-09/Fase 4:** `gh issue edit --state closed` → `gh issue close` em `packages/cli/src/github/lib/reconcile.mjs` (sub-issues #93, #95-99 fechadas automaticamente).
- [x] **Correção pós-merge TG-09/Fase 4:** sync local de `master` tornou-se opcional via config `agents.syncLocalIntegrationBranch` (default `false` em worktree secundária) em `github sync done` e `github sync reconcile`; erro de cleanup em worktree reportado como `info`, não `warning`.

## Em progresso 🔄
- [ ] Fase 5 — TG-10 (CI/docs-gate) e TG-11 (auditoria semanal).

## Falta ⏳
- [ ] Decidir o destino da TG-11 (reativar o `docs-audit` ou aposentar a tarefa)
- [ ] Implementar TG-12 a TG-14 conforme `tasks.md` (frontmatter único, spec-reader desacoplado, GitHub Project opcional)

## Bloqueado 🚫
- Nenhum bloqueador.

## Dependências
- **Depende de (upstream):** nenhuma.
- **É dependência de (downstream):** nenhuma.

## Como retomar (próximo passo concreto)
1. Decidir o destino da TG-11 (`docs-audit` desativado em 2026-08-05).
2. Implementar a TG-12 (`lib/frontmatter.mjs` único).
3. Seguir para TG-13/TG-14 conforme `tasks.md`.

## Verificação
- `senescal docs check conventions` passa limpo.
- `senescal docs check prds` passa limpo.
- Milestone #12 ativo em `.milestone-active.json`.

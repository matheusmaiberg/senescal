---
feature: "sync-fluxo-fixes"
type: tests
title: "Sync Fluxo Fixes — Testes"
updated: "2026-07-17" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
aliases: ["sync-fluxo-fixes-tests"]
cssclasses: [spec, spec-tests]
tags: [spec, tests]
---

# Testes — Sync Fluxo Fixes

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [tasks.md](tasks.md)

## Estratégia

Predominam **unitários puros** (`node --test`, zero rede): toda decisão nova é
extraída como pure function com seam `_deps` quando precisa de lookup (padrão
`resolveIssueRef`). Bugs recorrentes (TEMA 1 recaiu 2×; fuzzy-close; falsos
positivos de hook reproduzidos ao vivo) ganham **teste de regressão
obrigatório** no mesmo PR do fix. Integração leve via os testes existentes dos
consumidores (context/playbook/queue/start). E2e manual: dry-runs em campo.

## Cobertura por requisito (fase 1)

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| SFF-001..006 | unit | `packages/cli/test/issue-state-canonical.test.mjs` (novo) + `playbook.test.mjs`, `queue-lease.test.mjs`, `context.test.mjs` | `[ ]` |
| SFF-010..012 | unit | `packages/cli/test/reconcile-linked-issues.test.mjs` (novo) + `sync-done-merged.test.mjs` | `[ ]` |
| SFF-020..024 | unit | `packages/cli/test/hooks-command-verbs.test.mjs` (novo) + `pretool-package-manager.test.mjs`, `setup-run-claude.test.mjs` | `[ ]` |
| SFF-030..032 | unit | `packages/cli/test/sync-start-worktree.test.mjs` (novo) + `detached-main-gate.test.mjs`, `agent-node-modules-link.test.mjs` | `[ ]` |
| SFF-040..045 | unit | fase 2 — definir nas issues da f2 | `[ ]` |
| SFF-050..055 | unit | fase 3 — definir nas issues da f3 | `[ ]` |

## Comandos

```bash
# Todos os testes do CLI (Windows-safe)
cd packages/cli && node --test

# Um arquivo específico
cd packages/cli && node --test test/issue-state-canonical.test.mjs
```

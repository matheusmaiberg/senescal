---
feature: "sync-fluxo-fixes"
type: prd
title: "Corrigir o fluxo github sync do prismanage (6 casos)"
status: in-progress
owner: "Matheus Maiberg"
updated: "2026-07-15"
created: "2026-07-15"
scope: "packages/cli/src/github/sync/{pr,done,spec-pr,reconcile}.mjs + lib/{milestones,sync-helpers,reconcile}.mjs + lib/specs.mjs"
aliases: ["sync-fluxo-fixes-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Corrigir o fluxo github sync

## 1. Problema e contexto

Ao publicar um PR de spec no repositório consumidor (`fimdatrilha.com.br`),
o fluxo `prismanage github sync` trombou em 6 limites: 2 bloqueadores
(CASO 1 — PR de spec sem issue dona; CASO 4 — sync done não processa PR já
mergeado), 2 de corretude (CASO 2 — milestone errado; CASO 3 — `gh pr edit
--milestone` quebra com Projects classic deprecado) e 2 de qualidade de vida
(CASO 5 — auto-merge não fecha `Closes #N`; CASO 6 — sync pr descarta body custom).

## 2. Objetivos e não-objetivos

**Objetivo:** caminho de primeira classe para PR de spec; sync done robusto a
PRs mergeados por workflow/app; milestone correto via API não-deprecada;
fechamento determinístico de issues referenciadas.

**Não-objetivos (⛔):** migrar o repo de Projects classic → Projects v2
(avaliado, fora de escopo); mudar o contrato 1-issue-1-PR do `sync pr`
(canônico).

## 3. Estado atual (factual)

- `sync/pr.mjs` exigia issue dona; aplicava o milestone ativo **antes** do da
  issue (`ativo ?? meta`, invertido); usava `gh pr edit --milestone`.
- `sync/done.mjs` só buscava PRs ABERTOS; rejeitava `state !== OPEN`.
- Não havia plugin para PR de spec nem reconcile standalone.

## 4. Solução proposta

Helpers centralizados em `lib/`: `setMilestone` (REST PATCH `issues/<n>`,
PR=issue), `choosePRMilestone`, `classifyPRAction`, `parseTasksForPR`,
`parseFrontmatter` (exportada de `specs.mjs`), `reconcileMergedPR` (extraído de
`done.mjs`). Novos plugins `sync/spec-pr` (PR de spec sem issue) e
`sync/reconcile` (varredura pós-merge). Decisões extraídas em pure functions
testáveis.

## 5. Requisitos

Ver `ears.md`. Cada CASO mapeia a comportamentos verificáveis por teste
unitário (pure functions) e dry-run em campo.

## 6. Decisões tomadas

CASO 1 → plugin separado (coesão, não incha `pr.mjs`). CASO 5 → CASO 4 +
`sync reconcile` standalone. `setMilestone` canônico, `setIssueMilestone`
vira wrapper de compat. Ver `decisions.md`.

## 7. Fases de entrega

Único PR (`worktree-sync-fluxo-fixes`), commits lógicos por CASO/grupo.

## 8. Riscos e mitigações

- Risco: regressão no `sync pr`/`sync done`. Mitigação: 717 testes + dry-runs.
- Risco: busca merged ambígua por título. Mitigação: aceitar `#N` direto.

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md)

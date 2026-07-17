---
feature: "sync-fluxo-fixes"
type: tasks
title: "Sync Fluxo Fixes — Tasks"
status: in-progress
updated: "2026-07-17"
created: "2026-07-15"
prefix: "SFF"
aliases: ["sync-fluxo-fixes-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — Sync Fluxo Fixes

Plano em **grupos de tarefa (TG)**, por fase, cada um mapeado a IDs `SFF-NNN` do [ears.md](ears.md).

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## FASE 0 — Fluxo sync do consumidor (6 CASOS) — SHIPPED

> Entregue em 2026-07-15 (PR único, branch `worktree-sync-fluxo-fixes`), antes
> da numeração EARS SFF existir. Mantido como histórico — ver decisions.md D-02.

### TG-01 — Helpers de lib (fundação)
**Arquivos:** `lib/milestones.mjs`, `lib/sync-helpers.mjs`, `lib/specs.mjs`
- [x] `setMilestone` canônico (REST); `setIssueMilestone` vira wrapper
- [x] `parseFrontmatter` exportada de `specs.mjs`; `parseTasksForPR` movido
- [x] `choosePRMilestone` (CASO 2) e `classifyPRAction` (CASO 4) — pure

### TG-02 — CASO 2+3+6 em sync/pr.mjs
- [x] milestone `meta ?? ativo`; `setMilestone` REST; `--body-file` preserva body

### TG-03 — CASO 1: sync/spec-pr.mjs
- [x] PR de spec sem issue dona; não move board

### TG-04 — CASO 4: sync/done.mjs aceita MERGED
- [x] busca aceita `#N` / merged / branch; `classifyPRAction` bifurca merge|reconcile

### TG-05 — CASO 5: sync/reconcile.mjs + reconcileMergedPR
- [x] `reconcileMergedPR` extraído de `done.mjs`; plugin varre PRs merged

---

## FASE 1 — Integridade de estado e fluxo · EARS: SFF-001..006, SFF-010..012, SFF-020..024, SFF-030..032

> O que queima ciclos hoje: estado zombie (TEMA 1, recaiu 2×), fechamento em
> cascata por fuzzy (TEMA 7), 4 hooks com falso positivo diário (TEMA 2+L7) e
> o deadlock do fluxo canônico (TEMA 3).

### TG-06 — Estado canônico da issue nos checks  ·  EARS: SFF-001, SFF-002, SFF-003, SFF-004, SFF-005, SFF-006
**Arquivos:** `src/github/lib/queries.mjs`, `src/github/check/context.mjs`, `src/github/check/playbook.mjs`, `src/github/sync/start.mjs`, `test/issue-state-canonical.test.mjs` (novo)
- [ ] **Test:** meta com `state`/`pipelineState`; playbook CLOSED falha; context anota drift; start recusa CLOSED; queue exclui CLOSED (regressão)
- [ ] **Impl:** `findIssueWithMetadata` retorna `state` + `pipelineState`; consumers checam
- [ ] **Review:** nenhuma superfície reporta issue CLOSED como acionável

### TG-07 — Fechamento determinístico no reconcile  ·  EARS: SFF-010, SFF-011, SFF-012
**Arquivos:** `src/github/lib/reconcile.mjs`, `test/reconcile-linked-issues.test.mjs` (novo)
- [ ] **Test:** PR sem refs explícitas → zero fechamentos; sub-issue não referenciada nunca fecha; label pipeline:* removida ao fechar
- [ ] **Impl:** remover fallback fuzzy; cascata de sub-issues vira opt-in explícito; limpeza de label
- [ ] **Review:** nenhum caminho fecha issue que o PR não referencia

### TG-08 — Precisão dos 4 hooks (tokenizador ciente de aspas)  ·  EARS: SFF-020, SFF-021, SFF-022, SFF-023, SFF-024
**Arquivos:** `templates/claude/hooks/lib/command-verbs.mjs` (novo), `templates/claude/hooks/pretool-guard.mjs`, `pretool-prismanage-lock.mjs`, `pretool-package-manager.mjs`, `posttool-clear-hint.mjs`, `test/hooks-command-verbs.test.mjs` (novo)
- [ ] **Test:** literal em commit -m/grep/echo não bloqueia; verbo real (inclusive `git -C`) bloqueia; `sync done --help` não sinaliza fronteira
- [ ] **Impl:** tokenizador com máscara de aspas + verbo por segmento; 4 hooks consomem
- [ ] **Review:** precisão sobe SEM perder proteção (recall `git -C` incluído)

### TG-09 — sync start worktree-first  ·  EARS: SFF-030, SFF-031, SFF-032
**Arquivos:** `src/agent/lib/provision.mjs` (novo, extraído), `src/agent/sync/start.mjs`, `src/github/sync/start.mjs`, `test/sync-start-worktree.test.mjs` (novo)
- [ ] **Test:** no main dir → provisiona worktree `worktrees/issue-<N>`; em worktree isolada → checkout in place; provisão compartilhada única
- [ ] **Impl:** extrair `provisionWorktree` do agent start; github sync start consome
- [ ] **Review:** fluxo canônico `start → implement → commit` sem deadlock nem `git -C` de evasão
Depende de: TG-06

---

## FASE 2 — Paridade gh determinística · EARS: SFF-040..045

> Mata a razão de agentes recorrerem ao `gh` cru (que o lock bloqueia).

### TG-10 — `github check issue <n>`  ·  EARS: SFF-040
**Arquivos:** `src/github/check/issue.mjs` (novo)
- [ ] leitura por número: state/body/labels/milestone/assignees, off-board incluído

### TG-11 — `sync update-desc` por número e off-board  ·  EARS: SFF-041
**Arquivos:** `src/github/sync/update-desc.mjs`
- [ ] aceitar `#N` via `resolveIssueRef`; título vira fallback
Depende de: TG-10

### TG-12 — `sync pr --issue / --closes`  ·  EARS: SFF-042
**Arquivos:** `src/github/sync/pr.mjs`
- [ ] referência determinística desacoplada da branch; multi-`Closes #`

### TG-13 — PR de docs sem issue dona  ·  EARS: SFF-043
**Arquivos:** `src/github/sync/spec-pr.mjs` ou `sync/pr.mjs`
- [ ] caminho sancionado p/ docs fora de `docs/especificacoes/`
Depende de: TG-12

### TG-14 — `sync journal --body-file`  ·  EARS: SFF-044
**Arquivos:** `src/github/sync/journal.mjs`, `src/github/lib/` (helper texto|arquivo)
- [ ] helper DRY compartilhado com `sync comment`

### TG-15 — Schema declarativo de flags no help  ·  EARS: SFF-045
**Arquivos:** `bin/prismanage.mjs`, `src/_engine/discover.mjs`, `src/_engine/validate.mjs`
- [ ] campo `flags` no contrato de plugin + render + validação

---

## FASE 3 — Ambiente & DX · EARS: SFF-050..055

### TG-16 — `agent sync remove` vs origin  ·  EARS: SFF-050
**Arquivos:** `src/agent/sync/remove.mjs`
- [ ] comparar contra `origin/<integrationBranch>` (fetch/merge-base)

### TG-17 — Workflows portáveis (sem model pin, sem path fixo)  ·  EARS: SFF-051, SFF-052
**Arquivos:** `templates/claude/workflows/agent-task.mjs`
- [ ] remover `model:` das linhas 84/141; gate de typecheck vem do repo alvo

### TG-18 — Windows: gates e lifecycle de worktree  ·  EARS: SFF-053, SFF-054
**Arquivos:** geração/documentação de gates; `src/agent/lib/`, `src/agent/sync/{remove,finish,prune}.mjs`
- [ ] unlink de junction em TODO caminho de remoção; gates Windows-safe

### TG-19 — CLI global vs local  ·  EARS: SFF-055
**Arquivos:** `bin/prismanage.mjs`, `src/_engine/`
- [ ] resolução de config/plugins consistente a partir do cwd

---

## Definition of Done (por fase)
- [ ] Suíte `cd packages/cli && node --test` verde, sem regressão
- [ ] `prismanage github check ears --milestone <n>` ✓ (todo SFF da fase coberto)
- [ ] Hooks corrigidos no TEMPLATE + `setup run claude --overwrite` re-hidrata
- [ ] decisions.md atualizado

## Rastreabilidade TG → arquivos

| TG | Fase | EARS | Arquivos |
|----|------|------|----------|
| TG-06 | 1 | SFF-001..006 | queries.mjs, check/{context,playbook}.mjs, sync/start.mjs |
| TG-07 | 1 | SFF-010..012 | lib/reconcile.mjs |
| TG-08 | 1 | SFF-020..024 | templates/claude/hooks/* + hooks/lib/ |
| TG-09 | 1 | SFF-030..032 | agent/lib/provision.mjs, agent/sync/start.mjs, github/sync/start.mjs |
| TG-10..15 | 2 | SFF-040..045 | check/issue.mjs, sync/{update-desc,pr,spec-pr,journal}.mjs, engine |
| TG-16..19 | 3 | SFF-050..055 | agent/sync/*, templates/claude/workflows, engine/bin |

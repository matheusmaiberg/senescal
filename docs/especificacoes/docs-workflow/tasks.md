---
feature: "docs-workflow"
type: tasks
title: "Docs Workflow — Tasks"
status: draft
updated: "2026-07-15"
created: "2026-07-15"
prefix: "DOC"
aliases: ["docs-workflow-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — Docs Workflow

> **Template.** Plano de implementação em **grupos de tarefa (TG)**, em ordem de dependência,
> cada um mapeado a IDs `<PREFIX>-NNN` do [ears.md](ears.md). Apague esta citação ao preencher.

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

## Modelo de execução — waves por grupo de tarefa

Cada **TG** passa por 3 waves antes do próximo começar:
1. **Wave 1 — Teste:** escreve os testes a partir do EARS; devem falhar (impl ausente).
2. **Wave 2 — Implementação:** lê os testes + spec, implementa, roda `tsc -b` + testes até verde.
3. **Wave 3 — Revisão:** revisa o diff do grupo; corrige bloqueadores e re-roda.

Ao final: **Wave final — dois checkers em paralelo:** anti-pattern + bugs.

> **Commits semânticos graduais:** um commit por TG após a Wave 3 passar. Atualize o [status.md](status.md) a cada TG.

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## Pré-requisitos / correções de spec

- Decidir DOC-D01 (owner vs assignee), DOC-D02 (staleness/evergreen), DOC-D03 (local vs CI merge gate).
- Confirmar que `.prismanage/config.json` tem `githubProject` configurado (já tem).

## FASE 1 — Gating local

### TG-01 — Severidade diferenciada em docs check conventions  ·  EARS: DOC-001
**Arquivos:** `packages/cli/src/docs/check/conventions.mjs`
- [ ] **Test:** Validar que valores inválidos de frontmatter retornam `status: 'error'` e campos ausentes retornam `status: 'warn'`.
- [ ] **Impl:** Alterar `conventions.mjs` para emitir itens com `severity` por violação; computar `ok` e `status` corretamente.
- [ ] **Review:** Re-rodar `prismanage docs check conventions` e confirmar que as violações anteriores (`branch=master`, `owner=""`) seriam `error`.

### TG-02 — Pre-commit respeita error/warn  ·  EARS: DOC-002, DOC-003
**Arquivos:** `packages/cli/hooks/pre-commit.cjs`
- [ ] **Test:** Simular `docs check conventions` retornando `error` e confirmar que o commit é bloqueado.
- [ ] **Impl:** Remover `try/catch` que engole falhas; acumular `failures` a partir do exit code/JSON do subprocesso.
- [ ] **Review:** Commit de teste com violação `error` deve ser bloqueado; commit com apenas `warn` deve passar.

### TG-03 — Pre-push com docs check prds  ·  EARS: DOC-004
**Arquivos:** `packages/cli/src/docs/check/prds.mjs`, `packages/cli/hooks/pre-push.cjs`
- [ ] **Test:** Confirmar que `prds.mjs` é descoberto pelo hook quando `when` inclui `pre-push`.
- [ ] **Impl:** Adicionar `'pre-push'` ao array `when` de `prds.mjs`.
- [ ] **Review:** Push em branch de feature deve exibir painel de PRDs sem bloquear.

## FASE 2 — Spec bootstrap

### TG-04 — --feature em agent sync start  ·  EARS: DOC-005, DOC-006, DOC-007
**Arquivos:** `packages/cli/src/agent/sync/start.mjs`, `packages/cli/src/docs/make/spec.mjs`
- [ ] **Test:** `agent sync start issue-xyz --feature nova-feature` cria spec preenchida; `agent sync start context-layer --feature context-layer` reusa spec existente.
- [ ] **Impl:** Adicionar flag `--feature`; chamar `docs make spec` internamente quando necessário; abortar se metadados corrompidos.
- [ ] **Review:** Specs novas não têm `branch=master` nem `owner=""`.

## FASE 3 — Integração specs ↔ GitHub

### TG-05 — issue/milestone no status.md  ·  EARS: DOC-008, DOC-009
**Arquivos:** `packages/cli/src/docs/make/spec.mjs`, `packages/cli/templates/specs/status.md`, `packages/cli/src/github/make/issues-from-spec.mjs`
- [ ] **Test:** `issues-from-spec` atualiza `status.md` com número da issue pai e sub-issues.
- [ ] **Impl:** Adicionar campos `issue`/`milestone` ao template; fazer `issues-from-spec` reescrever `status.md` idempotente.
- [ ] **Review:** Re-executar `issues-from-spec` não duplica issues nem quebra frontmatter.

### TG-06 — Checklist da spec no body do PR  ·  EARS: DOC-010
**Arquivos:** `packages/cli/src/github/sync/pr.mjs`, `packages/cli/src/lib/spec-to-pr.mjs` (novo)
- [ ] **Test:** `github sync pr` gera body com checklist de docs.
- [ ] **Impl:** Criar `lib/spec-to-pr.mjs` que recebe feature e retorna `{title, body, checklist}`.
- [ ] **Review:** PR criado contém checklist extraído de `tasks.md`/`status.md`.

### TG-07 — Sincronizar dependências specs ↔ GitHub  ·  EARS: DOC-011
**Arquivos:** `packages/cli/src/github/sync/deps.mjs` (se existir) ou novo plugin
- [ ] **Test:** `github sync deps --milestone N` cria relações `blocked_by` a partir de `depends_on`.
- [ ] **Impl:** Mapear wikilinks/lista YAML para dependências nativas do GitHub Project.
- [ ] **Review:** Board reflete dependências declaradas nas specs.

## FASE 4 — Gates de merge

### TG-08 — docs check em agent sync finish  ·  EARS: DOC-012
**Arquivos:** `packages/cli/src/agent/sync/finish.mjs`
- [ ] **Test:** `finish` aborta quando `docs check conventions` retorna `error`.
- [ ] **Impl:** Chamar `docs check conventions --json` antes do merge; bloquear em `error`.
- [ ] **Review:** Integração só prossegue com docs íntegras.

### TG-09 — docs check em github sync done  ·  EARS: DOC-013
**Arquivos:** `packages/cli/src/github/sync/done.mjs`
- [ ] **Test:** `done` verifica CI docs gate verde antes de mergear.
- [ ] **Impl:** Validar que `statusCheckRollup` inclui job obrigatório de docs.
- [ ] **Review:** Merge bloqueado se CI de docs falhar.

## FASE 5 — CI e auditoria

### TG-10 — GitHub Actions docs-gate  ·  EARS: DOC-014
**Arquivos:** `.github/workflows/docs-gate.yml`
- [ ] **Test:** PR com violação `error` falha o check; PR limpo passa.
- [ ] **Impl:** Criar workflow que roda `docs check conventions` e `docs check prds`.
- [ ] **Review:** Check aparece na aba Checks do PR.

### TG-11 — Auditoria semanal docs-audit  ·  EARS: DOC-015
**Arquivos:** `.github/workflows/docs-audit.yml`
- [ ] **Test:** Workflow manual/disparado cria issue com lista de specs stale/links quebrados.
- [ ] **Impl:** Criar workflow scheduled + comando `prismanage docs check prds --json`.
- [ ] **Review:** Issue semanal é criada e atribuída a `default_assignee`.

## FASE 6 — Arquitetura

### TG-12 — lib/frontmatter.mjs único  ·  EARS: DOC-016
**Arquivos:** `packages/cli/src/lib/frontmatter.mjs`, plugins de docs
- [ ] **Test:** Todos os plugins usam o mesmo parser; testes cobrem YAML com listas e valores com `:`.
- [ ] **Impl:** Extrair parser, substituir em `conventions.mjs`, `prds.mjs`, `issues-from-spec.mjs`.
- [ ] **Review:** Zero mudança de comportamento nos checks existentes.

### TG-13 — lib/spec-reader.mjs desacoplado  ·  EARS: DOC-017
**Arquivos:** `packages/cli/src/lib/spec-reader.mjs`
- [ ] **Test:** Plugins leem specs através da camada, não diretamente do filesystem.
- [ ] **Impl:** Criar `spec-reader` com métodos `listFeatures`, `readFeature`, `resolveFeatureDir`.
- [ ] **Review:** Novos plugins consomem `spec-reader` sem conhecer paths internos.

### TG-14 — GitHub Project opcional  ·  EARS: DOC-018
**Arquivos:** `.prismanage/config.json`, `packages/cli/src/github/lib/config.mjs`, comandos de sync
- [ ] **Test:** Com `githubProject` vazio, `sync pr`/`done` funcionam sem mover cards.
- [ ] **Impl:** Tornar board operations best-effort quando projeto não configurado.
- [ ] **Review:** Comandos não quebram sem Project configurado.

---

## Wave final — dois checkers
- [ ] **Anti-pattern checker** (`packages/cli/src/docs/`, `packages/cli/src/agent/`, `packages/cli/src/github/`): foco em acoplamento, duplicação, lógica em hooks.
- [ ] **Bugs checker** (arquivos tocados + checks de docs): foco em falsos positivos/negativos, idempotência, degradação graciosa.

## Definition of Done (feature)
- [ ] Todo requisito `DOC-NNN` do ears.md coberto por teste
- [ ] `tsc -b` limpo · suíte de testes verde · sem regressão
- [ ] Teste de **integração** do fluxo principal ponta-a-ponta (pre-commit → PR → merge)
- [ ] `status.md` atualizado e `decisions.md` registra as decisões tomadas
- [ ] `runbook.md` atualizado **se** a feature tocou deploy/infra/flag/secret/cron (senão, opcional)

## Rastreabilidade TG → EARS → arquivos

| TG | EARS | Arquivos | Pronto p/ buildar |
|----|------|----------|-------------------|
| TG-01 | DOC-001 | `packages/cli/src/docs/check/conventions.mjs` | ✅ agora |
| TG-02 | DOC-002, DOC-003 | `packages/cli/hooks/pre-commit.cjs` | ✅ agora |
| TG-03 | DOC-004 | `packages/cli/src/docs/check/prds.mjs`, `packages/cli/hooks/pre-push.cjs` | ✅ agora |
| TG-04 | DOC-005..DOC-007 | `packages/cli/src/agent/sync/start.mjs`, `packages/cli/src/docs/make/spec.mjs` | ✅ agora |
| TG-05 | DOC-008, DOC-009 | `packages/cli/src/docs/make/spec.mjs`, `packages/cli/templates/specs/status.md`, `packages/cli/src/github/make/issues-from-spec.mjs` | ✅ agora |
| TG-06 | DOC-010 | `packages/cli/src/github/sync/pr.mjs`, `packages/cli/src/lib/spec-to-pr.mjs` | ✅ agora |
| TG-07 | DOC-011 | `packages/cli/src/github/sync/deps.mjs` ou novo | ✅ agora |
| TG-08 | DOC-012 | `packages/cli/src/agent/sync/finish.mjs` | ✅ agora |
| TG-09 | DOC-013 | `packages/cli/src/github/sync/done.mjs` | ✅ agora |
| TG-10 | DOC-014 | `.github/workflows/docs-gate.yml` | ✅ agora |
| TG-11 | DOC-015 | `.github/workflows/docs-audit.yml` | ✅ agora |
| TG-12 | DOC-016 | `packages/cli/src/lib/frontmatter.mjs` | ✅ agora |
| TG-13 | DOC-017 | `packages/cli/src/lib/spec-reader.mjs` | ✅ agora |
| TG-14 | DOC-018 | `.prismanage/config.json`, `packages/cli/src/github/lib/config.mjs` | ✅ agora |

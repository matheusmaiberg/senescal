---
feature: "docs-workflow"
type: ears
title: "Docs Workflow — EARS"
updated: "2026-07-15"
created: "2026-07-15"
prefix: "DOC"
aliases: ["docs-workflow-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — Docs Workflow

> **Template.** EARS = requisitos **numerados e testáveis**, derivados do [prd.md](prd.md).
> Cada requisito vira (idealmente) um teste. O `prefix` vive no frontmatter.
> Apague esta citação ao preencher.

## Convenções

| Tipo EARS | Template |
|---|---|
| Ubíquo | "O sistema deve `<resposta>`" |
| Evento | "QUANDO `<gatilho>`, o sistema deve `<resposta>`" |
| Estado | "ENQUANTO `<estado>`, o sistema deve `<resposta>`" |
| Indesejado | "SE `<condição>`, o sistema deve `<resposta>`" |
| Opcional | "ONDE `<feature incluída>`, o sistema deve `<resposta>`" |

---

## 1. Gating local

**DOC-001** — O sistema deve classificar violações de frontmatter inválido (`branch=master`, `owner=""`, `prefix=""`, status fora do enum) como `error`.

**DOC-002** — QUANDO o `pre-commit` rodar, o sistema deve bloquear o commit SE `docs check conventions` retornar `error`.

**DOC-003** — QUANDO o `pre-commit` rodar, o sistema deve imprimir avisos SEM bloquear SE `docs check conventions` retornar apenas `warn`.

**DOC-004** — O sistema deve rodar `docs check prds` no `pre-push` e alertar sobre specs stale, wikilinks quebrados e status inválidos.

## 2. Spec bootstrap

**DOC-005** — QUANDO `agent sync start` for invocado com `--feature <slug>`, o sistema deve criar a spec em `docs/especificacoes/<slug>/` se ela não existir.

**DOC-006** — QUANDO `agent sync start` for invocado com `--feature <slug>`, o sistema deve reutilizar a spec existente e abortar se seus metadados obrigatórios estiverem corrompidos.

**DOC-007** — O sistema deve preencher `branch`, `owner` e `prefix` no scaffold da spec com valores seguros ou abortar quando não for possível inferir.

## 3. Integração specs ↔ GitHub

**DOC-008** — O sistema deve permitir campos `issue` e `milestone` no frontmatter de `status.md`.

**DOC-009** — QUANDO `github make issues-from-spec` criar issues, o sistema deve atualizar o `status.md` com os números das issues pai e sub-issues criadas.

**DOC-010** — QUANDO `github sync pr` criar um PR, o sistema deve incluir no body um checklist extraído da spec.

**DOC-011** — O sistema deve sincronizar `depends_on`/`required_by` das specs com dependências nativas do GitHub Project quando solicitado.

## 4. Gates de merge

**DOC-012** — QUANDO `agent sync finish` for executado, o sistema deve rodar `docs check conventions` e bloquear o merge em caso de `error`.

**DOC-013** — QUANDO `github sync done` for executado, o sistema deve verificar que os checks de docs do CI estão verdes antes de mergear.

## 5. CI e auditoria

**DOC-014** — O CI deve falhar o job de `docs check conventions` quando o plugin retornar `error`.

**DOC-015** — O sistema deve executar uma auditoria semanal que abre issue listando specs stale, wikilinks quebrados e núcleo incompleto.

## 6. Arquitetura

**DOC-016** — O sistema deve ter um único parser de frontmatter em `lib/frontmatter.mjs` usado por todos os plugins de docs.

**DOC-017** — O sistema deve ter uma camada `lib/spec-reader.mjs` desacoplada de plugins específicos para leitura de specs.

**DOC-018** — QUANDO o GitHub Project não estiver configurado, o sistema deve degradar graciosamente os comandos que dependem de board.

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| DOC-001..DOC-004 | Gating local | `packages/cli/src/docs/check/conventions.mjs`, `packages/cli/src/docs/check/prds.mjs`, `packages/cli/hooks/pre-commit.cjs`, `packages/cli/hooks/pre-push.cjs` |
| DOC-005..DOC-007 | Spec bootstrap | `packages/cli/src/agent/sync/start.mjs`, `packages/cli/src/docs/make/spec.mjs` |
| DOC-008..DOC-011 | Integração GitHub | `packages/cli/src/docs/check/prds.mjs`, `packages/cli/src/github/make/issues-from-spec.mjs`, `packages/cli/src/github/sync/pr.mjs`, `packages/cli/src/github/sync/deps.mjs` |
| DOC-012..DOC-013 | Gates de merge | `packages/cli/src/agent/sync/finish.mjs`, `packages/cli/src/github/sync/done.mjs` |
| DOC-014..DOC-015 | CI/Auditoria | `.github/workflows/docs-gate.yml`, `.github/workflows/docs-audit.yml` |
| DOC-016..DOC-018 | Arquitetura | `packages/cli/src/lib/frontmatter.mjs`, `packages/cli/src/lib/spec-reader.mjs`, `.prismanage/config.json` |

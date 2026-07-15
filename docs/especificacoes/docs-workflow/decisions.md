---
feature: "docs-workflow"
type: decisions
title: "Docs Workflow — Decisões"
updated: "2026-07-15"
created: "2026-07-15"
aliases: ["docs-workflow-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# Docs Workflow — Decisões (log ADR-lite)

> **Template.** Registro do **porquê**. Toda decisão não-óbvia entra aqui — assim agentes
> não re-litigam nem se contradizem. Append-only: não apague; marque como `revisada` e
> adicione a nova. Mantenha a mais recente no topo. Apague esta citação ao preencher.

## D-01 — Usar severidade `error` para valores inválidos de frontmatter
- **Data:** 2026-07-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Valores como `branch=master`, `owner=""` e `prefix=""` serão classificados como `error`, bloqueando commit. Estrutura incompleta (arquivos faltando) continua `warn`.
- **Contexto / porquê:** Metadados corrompidos propagam para Obsidian graph, board e próximo agente. Estrutura incompleta é esperada enquanto a spec está sendo preenchida.
- **Alternativas rejeitadas:** Tudo `warn` — rejeitado porque violações reais foram ignoradas silenciosamente.
- **Impacto:** `packages/cli/src/docs/check/conventions.mjs`, `packages/cli/hooks/pre-commit.cjs`.

## D-02 — Separar checks locais e remotos em `docs check prds`
- **Data:** 2026-07-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** `docs check prds` deve ter modo `--local` (arquivos/frontmatter/wikilinks) e `--remote` (branch/PR/board). O padrão local pode rodar sem `gh` autenticado.
- **Contexto / porquê:** Reduz fragilidade em CI e permite rodar checks de docs sem depender de tokens GitHub.
- **Alternativas rejeitadas:** Sempre chamar `gh` — rejeitado porque quebra em ambientes sem token ou com GitHub Project desconfigurado.
- **Impacto:** `packages/cli/src/docs/check/prds.mjs`, CI workflows.

## D-03 — `depends_on`/`required_by` como lista YAML, wikilinks como view
- **Data:** 2026-07-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** A fonte de verdade de dependências entre specs será uma lista YAML no frontmatter (`depends_on: [feature-a, feature-b]`). Wikilinks `[[feature]]` continuam existindo para o Obsidian graph, mas são derivados/normalizados a partir da lista.
- **Contexto / porquê:** Wikilinks são difíceis de parsear deterministicamente (alias, heading, paths) e quebram silenciosamente ao renomear features.
- **Alternativas rejeitadas:** Manter wikilinks como fonte de verdade — rejeitado por não-determinismo.
- **Impacto:** `packages/cli/src/docs/check/prds.mjs`, template `status.md`, futuro `github sync deps`.

## D-04 — Hooks como orquestradores puros
- **Data:** 2026-07-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** `pre-commit.cjs` e `pre-push.cjs` devem chamar plugins via CLI (`prismanage ... --json`) e acumular falhas, sem conter lógica de parsing/validação.
- **Contexto / porquê:** Evita duplicação de parsers e facilita testar a lógica nos plugins.
- **Alternativas rejeitadas:** Manter regex de console.log e localização de `.md` no hook — rejeitado por acoplamento.
- **Impacto:** `packages/cli/hooks/pre-commit.cjs`, `packages/cli/hooks/pre-push.cjs`, novos plugins.

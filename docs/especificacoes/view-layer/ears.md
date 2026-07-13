---
feature: "view-layer"
type: ears
title: "View Layer — EARS"
updated: "2026-07-13"
created: "2026-07-13"
prefix: "VIEW"
aliases: ["view-layer-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — View Layer

Requisitos numerados e testáveis derivados do [prd.md](prd.md). Prefixo `VIEW`.

## 1. Tom semântico

**VIEW-001** — O sistema deve expor uma camada de tom semântico (`danger`, `warn`, `ok`, `muted`, `accent`) sobre o `colors.mjs`, resolvendo cor apenas quando stdout é um TTY interativo.

## 2. Renderização determinística

**VIEW-002** — SE stdout não é TTY (pipe, hook, CI) ou `NO_COLOR` está setado, o sistema deve renderizar todos os componentes em texto puro, sem escapes ANSI.

**VIEW-003** — ONDE a flag `--json` é passada, o sistema deve serializar os dados estruturados e ignorar a camada de view.

## 3. Componentes

**VIEW-004** — O componente `table()` deve alinhar colunas pela largura máxima de cada coluna e truncar células que excedam a largura do terminal.

**VIEW-005** — O componente `group()` deve agrupar itens por chave e renderizar cada grupo como uma seção rotulada.

**VIEW-006** — O componente `tree()` deve renderizar hierarquia com conectores (`├─`/`└─`) em TTY e indentação simples fora de TTY.

**VIEW-007** — O sistema deve prover os componentes `badges()`, `kv()` e `progress()` reutilizáveis pelos plugins.

## 4. Compatibilidade

**VIEW-008** — QUANDO um plugin piloto é migrado para o kit, o sistema deve produzir output funcionalmente equivalente ao anterior (mesmas linhas de dado, verificado por snapshot).

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| VIEW-001 | Tom | `src/lib/colors.mjs`, `src/lib/view.mjs` |
| VIEW-002..003 | Render | `src/lib/view.mjs`, `_engine/runner.mjs` |
| VIEW-004..007 | Componentes | `src/lib/view.mjs` |
| VIEW-008 | Compat | `github/check/milestones.mjs`, `_engine/list.mjs` |

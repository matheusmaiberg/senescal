---
feature: "workflows-v2"
type: decisions
title: "Workflows determinísticos v2 — Decisões"
updated: "2026-08-02"
created: "2026-08-01"
aliases: ["workflows-v2-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# Workflows determinísticos v2 — Decisões (log ADR-lite)

## D-01 — Agents vs personas: separação de fontes
- **Data:** 2026-08-01
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** `.claude/agents/` declara **capabilities** (tools, model defaults,
  isolation). `.claude/personas/` declara **identidade** (nome, tom, preâmbulo).
  A composição acontece em runtime — o workflow resolve a persona do agent e
  injeta o `preamble` no prompt renderizado pela instruction.
- **Contexto / porquê:** agents misturavam identidade e capabilities num único
  `.md`. Isso impedia reuso (ex.: dois implementadores com o mesmo conjunto de
  tools mas tom diferente) e tornava difícil mudar só o tom sem re-escrever o
  agent inteiro.
- **Alternativas rejeitadas:**
  - Manter tudo em agents/ com campo `tone` — mistura responsabilidades
  - Persona substitui agent integralmente — perde a definição de tools
- **Impacto:** F3 (#355) cria `lib/personas.mjs` e `.claude/personas/`; agents/
  continua mas sem campos de identidade (somente capabilities)

## D-02 — Loader de instructions: busca recursiva vs path explícito
- **Data:** 2026-08-01
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** O caller referencia instructions pelo **nome** (basename sem
  `.md`), não pelo path. O loader faz busca recursiva em subpastas de
  `.claude/instructions/` e cacheia o índice (nome → path absoluto).
- **Contexto / porquê:** a F2 reorganizou as instructions em subpastas por
  categoria (classify/, implement/, plan/, review/). Se o caller precisasse
  do path, qualquer reorganização quebraria os workflows. Buscar por nome
  torna a organização física transparente pro consumer.
- **Alternativas rejeitadas:**
  - Path explícito (`implement/executor`) — acopla caller à organização física
  - Registro manual (JSON/map) — drift, manutenção extra
- **Impacto:** WFV2-007; `walkDir` em `buildInstructionIndex()`; cache
  invalidado só por `_clearCache()` (exposto pra testes)

## D-03 — Frontmatter custom vs YAML completo
- **Data:** 2026-08-01
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** O parser de frontmatter das instructions é **custom** (regex
  `key: value`), não YAML completo. Suporta dotted keys, valores primitivos,
  arrays inline `[a, b, c]`, e comentários com `#`.
- **Contexto / porquê:** as instructions são lidas por um loader JS simples
  e não precisam de YAML completo (anchors, aliases, multi-line complexos).
  Parser custom = zero dependência externa, mais rápido, mais simples de
  debugar. Os metadados das instructions são planos (name, version, vars,
  agents, isolation) — nada justifica YAML completo.
- **Alternativas rejeitadas:**
  - `gray-matter` ou `js-yaml` — dependência externa, overhead pra pouco gain
  - JSON — menos legível em .md
- **Impacto:** `parseInstruction()` em `lib/instructions.mjs`; formato do
  frontmatter documentado em `arquitetura.md`

## D-04 — Templates: motor próprio vs Handlebars/Mustache
- **Data:** 2026-08-01
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Motor de template próprio (`lib/template.mjs`) com 3
  primitivas: `{{var}}`, `{{#if var}}...{{/if}}`, `{{#each items}}...{{/each}}`.
- **Contexto / porquê:** as instructions precisam de interpolação + condicional
  + iteração — nada além disso. Motor próprio = 50 linhas, zero deps, sintaxe
  compatível com o que já víamos nos prompts inline.
- **Alternativas rejeitadas:**
  - Handlebars — dependency pesada, features desnecessárias (partials, helpers)
  - Template literals JS — não funcionam em .md lido em runtime
- **Impacto:** `renderTemplate()` em `lib/template.mjs`

## D-05 — Recipes: compose() declarativo vs fluxo imperativo
- **Data:** 2026-08-01
- **Tipo:** técnica
- **Status:** aceita (alvo — F4 ainda não implementou)
- **Decisão:** Recipes declaram steps como array de `{step, run, vars}` e o
  `compose()` executa em sequência, passa outputs entre steps via template
  (`{{stepName.field}}`), aborta em falha de gate.
- **Contexto / porquê:** os workflows atuais misturam orquestração com lógica
  de fase. Separar em atômicos (1 fase) + recipes (orquestração) permite
  reuso: mudar a lógica de review = mudar 1 atômico, não 3 recipes.
- **Alternativas rejeitadas:**
  - Manter monolítico — duplicação, difícil manutenção
  - Workflow engine genérica (BPMN etc.) — over-engineering
- **Impacto:** F4 (#357) cria `lib/recipe.mjs` e `.claude/workflows/atomic/` + `recipes/`

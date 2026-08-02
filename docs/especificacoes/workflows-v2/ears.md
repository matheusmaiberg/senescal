---
feature: "workflows-v2"
type: ears
title: "Workflows determinísticos v2 — EARS"
updated: "2026-08-02"
created: "2026-08-01"
prefix: "WFV2"
aliases: ["workflows-v2-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — Workflows determinísticos v2

## Convenções

| Tipo EARS | Template |
|---|---|
| Ubíquo | "O sistema deve `<resposta>`" |
| Evento | "QUANDO `<gatilho>`, o sistema deve `<resposta>`" |
| Estado | "ENQUANTO `<estado>`, o sistema deve `<resposta>`" |
| Indesejado | "SE `<condição>`, o sistema deve `<resposta>`" |
| Opcional | "ONDE `<feature incluída>`, o sistema deve `<resposta>`" |

---

## 1. Schemas centralizados

**WFV2-001** — O sistema deve expor cada schema canônico (`REVIEW_SCHEMA`,
`IMPL_SCHEMA`, `EXECUTION_SCHEMA`, `GEN_SCHEMA`, `PLAN_SCHEMA`, `VERIFY_SCHEMA`,
`DISCOVERY_SCHEMA`) como export nomeado de `lib/schemas.mjs`.

**WFV2-002** — O sistema deve prover `extendSchema(base, extra)` para compor
variações sem re-declarar `properties`/`required`.

**WFV2-003** — O sistema deve prover `classifySchema(roles)` que gera enum
dinâmico de papéis em runtime a partir do roster.

**WFV2-004** — SE um workflow precisar de um schema, o sistema deve importá-lo
de `lib/schemas.mjs` — nunca declarar inline.

## 2. Instructions como fonte única de prompts

**WFV2-005** — O sistema deve prover `loadInstruction(name, vars)` que lê o
`.md`, parseia o frontmatter, valida `vars.required` e renderiza o template.

**WFV2-006** — O sistema deve cacheiar cada instruction parseada em memória
(Map) — re-leitura só após `_clearCache()`.

**WFV2-007** — O sistema deve buscar instructions recursivamente em subpastas
de `.claude/instructions/` — o caller referencia só pelo nome (sem path).

**WFV2-008** — SE `vars.required` tiver valor ausente ou vazio, o sistema deve
throw com mensagem indicando qual var faltou.

**WFV2-009** — O sistema deve suportar dotted keys no frontmatter
(`vars.required` → `meta.vars.required`) e valores string/number/boolean/array.

## 3. Template engine

**WFV2-010** — O sistema deve suportar `{{var}}` (interpolação),
`{{#if var}}...{{/if}}` (condicional) e `{{#each items}}...{{/each}}` (iteração).

## 4. Instruções organizadas por subpastas (F2)

**WFV2-011** — O sistema deve organizar `.claude/instructions/` em subpastas
por categoria de ação (`classify/`, `implement/`, `plan/`, `review/`).

**WFV2-012** — QUANDO um novo `.md` for adicionado, o sistema deve
indexá-lo automaticamente pela busca recursiva (sem registro manual).

## 5. Personas com herança (F3)

**WFV2-013** — ONDE persona concreta declarar `extends`, o sistema deve
resolver a persona base e mergear (concreta sobrepõe base, herança rasa).

**WFV2-014** — O sistema deve prover `resolvePersona(name)` em
`lib/personas.mjs` com cache em memória.

## 6. Recipes (F4)

**WFV2-015** — O sistema deve prover `compose(name, steps)` em
`lib/recipe.mjs` que executa steps em sequência e aborta em falha de gate.

**WFV2-016** — QUANDO um step referenciar output de step anterior via
`{{stepName.field}}`, o sistema deve interpolar antes de passar pro próximo step.

## 7. Cleanup (F5)

**WFV2-017** — SE um schema/prompt/persona estiver duplicado ou órfão após
a migração, o sistema deve detectá-lo (script de validação cross-repo).

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| WFV2-001..004 | Schemas | `.claude/workflows/lib/schemas.mjs` |
| WFV2-005..009 | Instructions | `.claude/workflows/lib/instructions.mjs` |
| WFV2-010 | Template | `.claude/workflows/lib/template.mjs` |
| WFV2-011..012 | Subpastas | `.claude/instructions/<categoria>/` |
| WFV2-013..014 | Personas | `.claude/workflows/lib/personas.mjs`, `.claude/personas/` |
| WFV2-015..016 | Recipes | `.claude/workflows/lib/recipe.mjs`, `.claude/workflows/recipes/` |
| WFV2-017 | Cleanup | script de validação |

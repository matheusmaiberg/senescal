---
feature: "workflows-v2"
type: prd
title: "Workflows determinísticos v2 — PRD"
status: in-progress
owner: "matheusmaiberg"
updated: "2026-08-02"
created: "2026-08-01"
scope: ".claude/workflows/, .claude/instructions/, .claude/personas/"
aliases: ["workflows-v2-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Workflows determinísticos v2

## 1. Problema e contexto

Os 5 workflows do prismanage (`agent-task`, `prismanage-task`,
`implement-milestone-issues`, `plan-milestone`, `review-open-prs`) estavam com
**duplicação horizontal**: schemas JSON declarados inline em cada workflow,
prompts de agente espalhados, helpers de CLI repetidos. O inventário inicial
(F0, #349) identificou **28+ duplicações** entre os 5 workflows, 14 instructions
em arquivos `.md` soltos, 8 schemas declarados múltiplas vezes.

**Quem sente:** qualquer agente/orquestrador que precise mudar um contrato —
precisa editar 3-5 arquivos em vez de 1. Reviewers também sofrem: o mesmo bug
de schema aparece em múltiplos PRs.

## 2. Objetivos e não-objetivos

**Objetivos:**
- Zero schemas/prompts/helpers inline nos workflows (cada contrato declarado
  uma única vez em `lib/`)
- Instructions como fonte única de prompts (`.md` com frontmatter, buscados
  recursivamente por nome)
- Personas nomeadas com herança (identidade de agente separada de capabilities)
- Recipes que compõem atômicos (orquestração declarativa)
- Cleanup final que garanta zero duplicados/órfãos

**Não-objetivos (⛔):**
- Mudar comportamento dos workflows (cada fase é additiva ou refatoração pura)
- Re-escrever os agents do zero (agents continuam em `.claude/agents/`)
- Trocar o Agent SDK (a lib é compatível com os schemas do SDK)

## 3. Estado atual (factual, pós-F2)

- **F0** ✅ — Mapeamento completo (14 instructions, 8 schemas, 5 workflows)
- **F1** ✅ — Migração dos workflows pra `lib/` (zero inline)
- **F2** ✅ — Reorganização de `.claude/instructions/` em subpastas por ação
  (`classify/`, `implement/`, `plan/`, `review/`)
- **F3-F5** — Pendentes (personas, recipes, cleanup)

Arquitetura detalhada: [arquitetura.md](arquitetura.md)
Mapeamento completo: [docs/milestones/workflows-v2-migration-map.md](../../milestones/workflows-v2-migration-map.md)

## 4. Solução proposta

**Camada `lib/`** (`.claude/workflows/lib/`):
- `schemas.mjs` — schemas canônicos + `extendSchema` + `classifySchema`
- `instructions.mjs` — loader recursivo de `.md` com frontmatter
- `template.mjs` — motor de template (`{{var}}`, `{{#if}}`, `{{#each}}`)
- `cli.mjs` — adapter pra invocar `prismanage --json`
- `packet.mjs` — helper de auto-carga de contexto por papel
- `parsers.mjs` — parsers puros (safeJsonParse, firstResult, etc.)
- `personas.mjs` (F3) — resolução de persona com herança
- `recipe.mjs` (F4) — `compose()` pra recipes

**Diretório `instructions/`** (`.claude/instructions/`):
- `classify/`, `implement/`, `plan/`, `review/` — 14 `.md` categorizados

**Diretório `personas/`** (F3, `.claude/personas/`):
- `_base/default.md` — persona canônica
- `<papel>/<nome>.md` — personas concretas com `extends: _base/default`

**Diretório `recipes/`** (F4, `.claude/workflows/recipes/`):
- `agent-task.mjs`, `prismanage-task.mjs`, `implement-milestone.mjs`

## 5. Requisitos

- Cada schema deve ser JSON Schema draft 7 válido (Agent SDK aceita direto)
- `loadInstruction()` deve validar `vars.required` e throw se ausente
- Loader deve cacheiar em memória (evitar re-leitura de disco)
- Frontmatter: dotted keys → objetos aninhados (`vars.required` → `meta.vars.required`)
- `compose()` de recipes deve abortar em falha de gate
- Personas: herança rasa (concreta sobrepõe, não mergeia arrays)

## 6. Decisões pendentes (💬)

- Como resolver `.claude/agents/` vs `.claude/personas/` na F3 (dupla fonte)?
  → Ver decisions.md D-01
- Qual o contrato de `outputs` entre steps de um recipe (F4)?

## 7. Fases de entrega

| Fase | Issue | Conteúdo | Status |
|---|---|---|---|
| F0 | #349 | Mapeamento de migração | ✅ |
| F0-doc | #350 | Doc do mapeamento | ✅ |
| F1 | #351 | Migração dos workflows pra lib | ✅ |
| F1-doc | #352 | Doc da migração | ✅ |
| F2 | #353 | Reorganização por subpastas | ✅ |
| F2-doc | #354 | Doc da reorganização | 🔄 |
| F3 | #355 | Personas com extends | ⏳ |
| F3-doc | #356 | Doc de personas | ⏳ |
| F4 | #357 | Recipes (atômicos + compostos) | ⏳ |
| F4-doc | #358 | Doc de recipes | ⏳ |
| F5 | #359 | Cleanup final | ⏳ |
| F5-doc | #360 | Doc de cleanup + migration guide | ⏳ |

## 8. Riscos e mitigações

| Risco | Mitigação |
|---|---|
| Loader recursivo ficar lento com muitos .md | Cache em memória (`instrCache` Map) |
| Schema desatualizado entre lib e workflow | Snapshot tests pegam drift |
| Persona base vs concreta com conflito de tipo | Throw no `parseInstruction` (já coberto) |
| Recipes sem gate = workflow frágil | `compose()` aborta em step falha |

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md) · [arquitetura.md](arquitetura.md)

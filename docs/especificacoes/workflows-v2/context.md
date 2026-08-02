---
feature: "workflows-v2"
type: context
title: "Workflows determinísticos v2 — Contexto"
updated: "2026-08-02"
created: "2026-08-01"
aliases: ["workflows-v2-context"]
cssclasses: [spec, spec-context]
tags: [spec, context]
---

# Workflows determinísticos v2 — Contexto para o agente (onboarding)

## Leia primeiro (na ordem)

1. `docs/especificacoes/workflows-v2/arquitetura.md` — arquitetura completa da
   lib, instructions, schemas, personas, recipes. É a fonte de verdade da
   estrutura-alvo.
2. `docs/milestones/workflows-v2-migration-map.md` — inventário pré-migração
   (28+ duplicações, 14 instructions, 8 schemas, 5 workflows).
3. `.claude/workflows/lib/instructions.mjs` — loader de instructions (a peça
   central do sistema; leia os comentários inline).
4. `.claude/workflows/lib/schemas.mjs` — schemas canônicos + `extendSchema` +
   `classifySchema`.
5. `.claude/instructions/` — os 14 `.md` de prompt (organizados em subpastas
   por categoria: classify/, implement/, plan/, review/).
6. `.claude/workflows/__tests__/` — snapshot tests + unit tests da lib.

## Padrão a espelhar

A lib segue o padrão **ports & adapters**: `lib/cli.mjs` é o adapter pro CLI
prismanage (único ponto de contato com `child_process`). Os workflows chamam
a lib, nunca o prismanage direto. Cada helper é testável isoladamente.

Novos helpers devem seguir o mesmo padrão:
- Função pura sempre que possível (parsers.mjs é o exemplo)
- Spawn de processo via `cli.mjs` (adapter único)
- Cache em Map em memória quando a leitura é custosa (instructions, personas)

## Glossário do domínio

- **Instruction** — arquivo `.md` com frontmatter (metadados) + corpo em
  markdown (template com `{{var}}`, `{{#if}}`, `{{#each}}`). Fonte única de
  prompts de agente.
- **Schema** — objeto JSON Schema (draft 7 subset) exportado por
  `lib/schemas.mjs`. O Agent SDK aceita direto no parâmetro `schema` de
  `agent()`.
- **Persona** — (F3, ainda não implementada) arquivo `.md` em
  `.claude/personas/` com `extends` pra herança rasa. Define identidade
  (nome, tom, preâmbulo) separada de capabilities.
- **Recipe** — (F4, ainda não implementado) workflow que orquestra atômicos.
  Declara steps como array; `compose()` executa em sequência.
- **Atômico** — (F4) workflow de uma fase (execute, review, plan, classify).
  Exporta `run(vars)`.
- **Packet block** — bloco markdown montado por `lib/packet.mjs` que instrui
  o subagente a auto-carregar contexto via `prismanage github check packet`.

## Invariantes inquebráveis

- Todo schema usado por workflow DEVE vir de `lib/schemas.mjs` (nunca inline)
- Todo prompt de agente DEVE vir de `lib/instructions.mjs` (nunca string
  inline no workflow)
- `loadInstruction(name)` DEVE validar `vars.required` — throw se ausente
- Instructions são buscadas por **nome** (não path) — a organização física é
  transparente pro caller
- Frontmatter das instructions usa parser custom (dotted keys, NÃO YAML
  completo) — ver D-03 em decisions.md

## Do / Don't

- ✅ Importar schemas de `lib/schemas.mjs` com nomes específicos (`REVIEW_SCHEMA`)
- ✅ Usar `extendSchema(base, extra)` pra variações (não re-declarar)
- ✅ Referenciar instructions pelo nome (`executor`, não `implement/executor.md`)
- ✅ Testar novas instructions com snapshot test (`__tests__/instructions.test.mjs`)
- ❌ Declarar schema inline no workflow
- ❌ Colocar prompt inline no workflow (use .md em `.claude/instructions/`)
- ❌ Usar YAML completo no frontmatter (use dotted keys + parser custom)
- ❌ Referenciar instruction pelo path (a organização física pode mudar)

## Comandos úteis

- Testes da lib: `cd .claude/workflows && node --test __tests__/`
- Validar convenções: `prismanage docs check conventions`
- Listar instructions: `prismanage list` (mostra workflows + plugins)
- Ver contexto: `prismanage github check context`

## Links externos

- [Agent SDK — `agent()` com schema](https://docs.anthropic.com/en/docs/agents)
- [Conventional Commits](https://www.conventionalcommits.org/)
- [JSON Schema draft 7](https://json-schema.org/draft-07/json-schema-release-notes.html)

## Fonte de verdade

A arquitetura-alvo vive em `docs/especificacoes/workflows-v2/arquitetura.md`.
O código implementado vive em `.claude/workflows/lib/` e `.claude/instructions/`.
Quando doc e código divergirem, o **código** é a fonte de verdade (a doc deve
ser atualizada pra refletir).

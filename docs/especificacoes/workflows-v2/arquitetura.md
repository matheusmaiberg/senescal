# Arquitetura — workflows determinísticos v2

> Resumo executivo da arquitetura-alvo do milestone #29. O inventário completo
> (14 instructions, 8 schemas, 5 workflows, 6 agents) e o plano de migração
> detalhado vivem em `docs/milestones/workflows-v2-migration-map.md`.
>
> **Milestone:** #29 — workflows-deterministicos-v2
> **Umbrella:** #348
> **Issue:** #350 (F0-doc)
> **Autor:** Bruno Teixeira (implementor)
> **Data:** 2026-08-01

## Seção 1: Visão geral

**Objetivo do milestone #29:** tornar os workflows do prismanage determinísticos
e livres de duplicação, com três pilares: **personas** nomeadas (identidade de
papel com herança), **instructions** como fonte única de prompts (nada de
strings inline nos workflows) e **schemas** centralizados (uma definição, um
validador). Hoje a infraestrutura existe em `.claude/workflows/lib/` (loader de
instructions com frontmatter, template engine, parsers puros, schemas
canônicos), mas nenhum dos 5 workflows a consome — cada um re-declara schemas e
prompts por conta própria, violando DRY.

**Mapeamento completo:** [`docs/milestones/workflows-v2-migration-map.md`](../../milestones/workflows-v2-migration-map.md)
(inventário por arquivo, tabela de duplicações com 28+ entradas, ordem de
migração F1-F5).

**Estado atual:** F0 concluída (mapeamento de migração, issue #349 mergeada).
Fases F1-F5 pendentes, executadas na ordem da Seção 3.

## Seção 2: Arquitetura target

- **Instructions:** `.claude/instructions/` organizadas por ação
  (`implement/`, `review/`, `plan/`, `create/`, `fix/`); workflows carregam via
  `loadInstruction('<nome>', vars)` em vez de prompts inline — F2 (#353)
- **Schemas:** `.claude/workflows/lib/schemas.mjs` como fonte única de schemas
  canônicos; workflows importam validadores em vez de re-declarar Zod inline —
  F1 (#351)
- **Personas:** `.claude/personas/` com herança via `extends` (`_base` +
  personas concretas por papel); identidade de agente resolvida em runtime —
  F3 (#355)
- **Workflows:** atômicos por ação (um arquivo = uma ação) + recipes compostos
  que orquestram atômicos sem re-declarar lógica — F4 (#357)
- **Cleanup:** remoção de duplicados residuais e validação cross-repo (nada de
  prompt/schema/persona órfão ou duplicado após a migração) — F5 (#359)

## Seção 3: Ordem de execução

| Issue | Fase | Título | Depende de |
|---|---|---|---|
| #350 | F0-doc | Documentar mapeamento | — |
| #351 | F1 | Migrar workflows pra lib | #350 |
| #352 | F1-doc | Documentar migração | #351 |
| #353 | F2 | Reorganizar instructions | #351 |
| #354 | F2-doc | Documentar reorganização | #353 |
| #355 | F3 | Personas com extends | #353 |
| #356 | F3-doc | Documentar personas | #355 |
| #357 | F4 | Recipes (workflows compostos) | #355 |
| #358 | F4-doc | Documentar recipes | #357 |
| #359 | F5 | Cleanup final | #357 |
| #360 | F5-doc | Documentar cleanup | #359 |

Cada fase de implementação (ímpar) é seguida da sua fase de documentação (par).
Dependências são sequenciais dentro do trilho doc, e a cadeia principal corre
#350 → #351 → #353 → #355 → #357 → #359.

## Seção 4: Referências

- **Mapeamento completo:** `docs/milestones/workflows-v2-migration-map.md`
- **Milestone:** #29 — workflows-deterministicos-v2
- **Umbrella:** #348

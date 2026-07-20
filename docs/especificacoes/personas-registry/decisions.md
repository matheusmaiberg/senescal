---
feature: "personas-registry"
type: decisions
title: "Registry unificado de personas e roles — Decisões"
updated: "2026-07-17"
created: "2026-07-17"
aliases: ["personas-registry-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# Registry unificado de personas e roles — Decisões (log ADR-lite)

> Registro do **porquê**. Append-only: não apague; marque como `revisada` e adicione a nova.
> Mantenha a mais recente no topo.

## D-05 — Posicionamento: feature própria, referenciada por f4 do agent-pipeline
- **Data:** 2026-07-17
- **Tipo:** técnica / organização do roadmap
- **Status:** aceita (pendente validação do dono)
- **Decisão:** Esta spec é uma **feature própria** (`docs/especificacoes/personas-registry/`),
  não uma fase formal do agent-pipeline. Quando f4 do agent-pipeline acontecer, ela é
  **citada como prerequisito já resolvido** (a "unificação" que f4 assume consolidada).
- **Contexto / porquê:** a roadmap de f1 (`docs/milestones/agent-pipeline-f1-...md` §Roadmap)
  lista f4 como "Paralelismo, commits & unificação" — mas o escopo de f4 é **autoria git por
  persona + `label:` nos workflows + fim das versões divergentes de implement/review**,
  onde "unificação" significa workflows, não registries. O refactor dos 3 registries é um
 _cleanup_ ortogonal (DRY/ISP) que f2/f3 já vão precisar (test-author em `ACTORS`,
  quality-gate como `kind:'gate'`). Prender a f4 atrasaria o benefício.
- **Alternativas rejeitadas:** (a) tornar f4 e bloquear até lá — adia ganho de
  extensibilidade que f2/f3 consomem; (b) tornar f2 — escopo de f2 é o agente test-author,
  não refactor estrutural; misturar infla o PR.
- **Impacto:** `status.md` (depends_on/required_by); referência cruzada com
  `docs/milestones/agent-pipeline-f4-*` quando este existir.

## D-04 — `kind` formaliza ISP: `llm|gate|human` (campos opcionais por kind)
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** `RoleSpec.kind` é um enum fechado `llm|gate|human` que **rege quais campos
  são obrigatórios**: `llm` exige `claudeAgent` + `model` (subagente Claude Code);
  `gate` dispensa ambos (nó determinístico `sh()`, sem LLM); `human` dispensa ambos
  (persona humana, posta com `gh auth` do dono, sem cor/claudeAgent/modelo).
- **Contexto / porquê:** hoje `humano` vive em `ACTORS`/`ROLE_VIEWS` mas é estruturalmente
  diferente (sem cor, sem modelo real — `null`); e `quality-gate` já é marcado `kind:'gate'`
  no `ROSTER` mas não tem entrada em `ACTORS` (legítimo: gate não tem modelo). Formalizar
  `kind` torna essa segregação **declarativa** em vez de implícita — o ISP do domínio
  (papéis têm capacidades diferentes, não são todos "LLMs com extras") passa a estar no tipo.
- **Alternativas rejeitadas:** (a) tudo opcional, sem `kind` — perde a validação (RoleSpec
  sem nada seria " válido"); (b) tipos distintos (`LlmRole`/`GateRole`/`HumanRole`) —
  overhead de schema discriminated union para 3 variantes.
- **Impacto:** AP-009, AP-016, AP-017; schema em TG-02.

## D-03 — `agents.roles` é **paralelo** a `agents.personas`, não fundido
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Override de `RoleSpec` mora em `agents.roles` do config; identidade (nome/
  voz/credenciais) permanece em `agents.personas`. `RoleSpec` e `Persona` são **tipos
  complementares**, unidos pela chave `role`, nunca um só objeto.
- **Contexto / porquê:** o invariante de `personas.mjs:5-9` — "PERSONAS_DEFAULT é sempre
  `{}`; nomes reais nunca no núcleo" — colide com `DEFAULT_ROLE_SPECS` que **vive no
  núcleo** (genérico, shippable, sem nomes). Fundir os tipos forçaria ou (a) nomes no
  núcleo (viola o invariante, decisão 1 de f1) ou (b) `RoleSpec` vazio no núcleo (perde o
  ponto). Paralelo preserva o split núcleo↔config que f1 estabeleceu: `RoleSpec` default
  em código, `Persona` default `{}`, override de ambos no config sob chaves distintas.
- **Alternativas rejeitadas:** (a) fundir em `agents.roles[role] = {color, name, voice,
  model, ...}` — viola o invariante split-núcleo↔config de f1; (b) sub-blocos
  `agents.roles[role].{spec, persona}` — aninhamento desnecessário, quebra compat com
  `agents.personas` hoje.
- **Impacto:** AP-011, AP-012; `.prismanage/config.json` schema.

## D-02 — Unificar 3 registries em 1 + projeções vs manter 3 com override
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Unificar `ROSTER` + `ACTORS` + `ROLE_VIEWS` num único `RoleSpec` por papel;
  os 3 objetos viram **projeções** (views) via `project(specs, fields)`, preservando a
  surface de API (exports nominais) — callers não percebem.
- **Contexto / porquê:** o sintoma canônico é `agent/check/roster.mjs:27` —
  `new Set([...personas, ...actors, ...ROSTER])` para responder "quais papéis existem?"
  Diferenças entre as 3 listas (`test-author`/`quality-gate` ausentes de `ACTORS`;
  `humano` ausente de `ROSTER`) **não são bugs**, mas a divergência força todo consumidor
  a saber qual fonte unir. Manter 3 com override (=adicionar `journal.actors`-like para
  `ROSTER` e `ROLE_VIEWS`) triplicaria o ponto de extensão — exacerbaria o problema em
  vez de resolvê-lo. Projeções preservam a API e o backward-compat (snapshots).
- **Alternativas rejeitadas:** (a) **manter 3, adicionar override em cada** — 3 overrides
  para adicionar 1 papel (pior que hoje); (b) **eliminar os 3 objects e importar direto de
  `roles.mjs` em todo caller** — quebra a API estável e obriga migração big-bang dos ~18
  consumidores; (c) **manter os 3 e adicionar `allRoles()` só p/ enum** — não resolve a
  divergência de papéis entre os mapas.
- **Impacto:** AP-009, AP-010, AP-013; `lib/roles.mjs` (novo), projeções em
  `roster.mjs`/`actors.mjs`/`render.mjs`.

## D-01 — Schema hand-rolled (zero deps), não `zod`/JSON-schema
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** confirmada (TG-02, issue #157) — implementado hand-rolled em
  `packages/cli/src/lib/schema.mjs`, zero dependência nova adicionada a
  `packages/cli/package.json`.
- **Decisão:** Validar `Persona` e `RoleSpec` com um **descritor declarativo hand-rolled**
  (objeto JS + função `validate(descriptor, value)` genérica de ~50 linhas), **sem nova
  dependência**.
- **Contexto / porquê:** o pacote `packages/cli` hoje tem **zero** deps de validação
  (`zod`/`ajv`/`joi` ausentes em `package.json`). O schema cobre **2 tipos** com **~10
  campos** cada — o peso de uma dependência (zod ~50kb min+gzip, API ampla) não se paga
  aqui. Adicionar dep também incha o `@prismanage/cli` publicado (instalado globalmente).
  O hand-rolled é determinístico, fica em `lib/` (camada 0), e mantém o ethos "deps mínimas"
  visível em `roster.mjs`/`personas.mjs` (sem imports externos). JSON-schema foi considerado
  mas exigiria `ajv` (peso similar ao zod) para ganho zero neste domínio pequeno.
- **Alternativas rejeitadas:** (a) **`zod`** — ergonomia e inferred types excelentes, mas
  dep pesada para 2 tipos pequenos; escolher só se o domínio crescer muito (>10 tipos);
  (b) **JSON-schema + `ajv`** — padrão interoperável, mas `ajv` é ainda mais pesado e o
  schema nunca é exportado (uso interno só); (c) **manter `validatePersona` procedural** —
  não escala para `RoleSpec`, não tipa, não deriva `light|full` declarativamente.
- **Impacto:** AP-016, AP-017; `packages/cli/src/lib/schema.mjs` (novo); se o revisor
  preferir zod, re-abrir esta decisão no PR.

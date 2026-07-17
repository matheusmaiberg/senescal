---
feature: "personas-registry"
type: ears
title: "Registry unificado de personas e roles — EARS"
updated: "2026-07-17"
created: "2026-07-17"
prefix: "AP"
aliases: ["personas-registry-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — Registry unificado de personas e roles

Requisitos numerados e testáveis derivados do [prd.md](prd.md). Prefixo `AP` — **continua
a numeração do agent-pipeline** (f1 = AP-001..008 em `docs/milestones/agent-pipeline-f1-...md`);
esta spec começa em **AP-009**.

## Convenções

| Tipo EARS | Template |
|---|---|
| Ubíquo | "O sistema deve `<resposta>`" |
| Evento | "QUANDO `<gatilho>`, o sistema deve `<resposta>`" |
| Estado | "ENQUANTO `<estado>`, o sistema deve `<resposta>`" |
| Indesejado | "SE `<condição>`, o sistema deve `<resposta>`" |
| Opcional | "ONDE `<feature incluída>`, o sistema deve `<resposta>`" |

---

## 1. Registro unificado (fonte única)

**AP-009** — O sistema deve declarar **um `RoleSpec` por papel** num único registro de
núcleo (`packages/cli/src/lib/roles.mjs`), contemplando todos os atributos hoje espalhados
pelos 3 registries: `color`, `claudeAgent`, `kind` (`'llm'|'gate'|'human'`), `model`
(opcional para `gate`/`human`) e `view` (`{order, tail}` — opcional, fallback `DEFAULT_VIEW`).

**AP-010** — O sistema deve expor `allRoles()` como **fonte canônica de "quais papéis
existem"**, substituindo a união manual `new Set([...personas, ...actors, ...ROSTER])`
atual em `agent/check/roster.mjs:27`.

## 2. Override por config (sempre expansível)

**AP-011** — QUANDO o bloco `agents.roles` está presente em `.prismanage/config.json`, o
sistema deve mesclá-lo recursivamente sobre `DEFAULT_ROLE_SPECS` em `resolveRoles(cfg)`,
permitindo **sobrescrever** qualquer campo de um papel existente **e** **adicionar** um
papel novo (completo: cor + claudeAgent + kind + model + view) **sem diff em código**.

**AP-012** — QUANDO uma persona existe apenas em `agents.personas` (config) **sem**
entrada correspondente em `agents.roles`, o sistema deve tratá-la como papel válido de
1ª classe com defaults seguros (sem cor, sem claudeAgent, kind `'llm'`, sem view própria →
`DEFAULT_VIEW`), preservando o comportamento de f1.

## 3. Projeções + equivalência comportamental (backward-compat)

**AP-013** — O sistema deve expor `ROSTER`, `ACTORS` e `ROLE_VIEWS` como **projeções**
derivadas do registro unificado via `project(specs, fields)`, produzindo **estritamente o
mesmo shape e valores** dos frozen objects atuais (`roster.mjs:21-28`, `actors.mjs:21-27`,
`render.mjs:44-50`), verificável por snapshot.

**AP-014** — ENQUANTO a configuração do projeto é o `.prismanage/config.json` vigente
(pré-refactor), o sistema deve produzir **output idêntico** em todos os comandos
consumidores (`agent check persona/roster`, `agent check status`, `sync journal/state/
comment/review`, `setup check tokens`, `setup run claude`), verificável pela suíte de
testes inteira (sem nova falha).

**AP-015** — QUANDO um papel sem entrada em `ROLE_VIEWS` precisa de recorte de contexto,
o sistema deve aplicar `DEFAULT_VIEW` (`ROLE_VIEWS.humano`), preservando o fallback atual
de `renderForRole` (`render.mjs:90`).

## 4. Schema declarativo (validação)

**AP-016** — O sistema deve validar `Persona` e `RoleSpec` por um **schema declarativo**
(objeto descritor + validador genérico, sem ramificações `if` por campo), substituindo a
validação procedural em `personas.mjs:56-64`. O schema tipa todos os campos, deriva o modo
`light|full` de `Persona` da presença de `tokenEnv`, e mantém o invariante
`tokenEnv → githubLogin` (fail-loud se quebrado).

**AP-017** — SE um `RoleSpec` tem `kind` inválido (fora de `llm|gate|human`), **ou** um
`RoleSpec`/`Persona` omite campo obrigatório (`name` em Persona), o sistema deve **rejeitar
fail-loud** no carregamento do config (mensagem cita o campo faltante e o papel) — nunca
aceitar silenciosamente.

## 5. Enums derivados (fim do drift)

**AP-018** — O sistema deve gerar **dinamicamente** a lista de papéis válidos nas mensagens
de erro de `github/sync/journal.mjs:65` e `github/sync/state.mjs:82` a partir de
`Object.keys(allRoles())`, eliminando a string literal hardcoded
`"spec-planner, implementor, pr-reviewer, orquestrador, humano"`.

**AP-019** — O sistema deve atualizar os **fix-hints** do instalador (`setup/run/claude.mjs:239`)
para apontar ao bloco `agents.roles` do `.prismanage/config.json` (em vez de "editar
`lib/roster.mjs`"), já que adicionar papel de 1ª classe deixou de ser diff em código.

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| AP-009 | Registro | `src/lib/roles.mjs` (novo) |
| AP-010 | Registro | `src/agent/check/roster.mjs`, `src/lib/roles.mjs` |
| AP-011 | Override | `src/lib/roles.mjs`, `src/github/lib/github.mjs`, `.prismanage/config.json` |
| AP-012 | Override | `src/lib/roles.mjs`, `src/agent/check/roster.mjs` |
| AP-013 | Projeções | `src/lib/roster.mjs`, `src/github/lib/actors.mjs`, `src/lib/context/render.mjs`, `src/lib/roles.mjs` |
| AP-014 | Backward-compat | todos os consumidores (≈18) + `packages/cli/test/*` |
| AP-015 | Projeções | `src/lib/context/render.mjs` |
| AP-016 | Schema | `src/lib/roles.mjs`, `src/lib/personas.mjs` |
| AP-017 | Schema | `src/lib/roles.mjs`, `src/lib/personas.mjs`, `src/github/lib/github.mjs` |
| AP-018 | Enums | `src/github/sync/journal.mjs`, `src/github/sync/state.mjs` |
| AP-019 | Fix-hints | `src/setup/run/claude.mjs` |

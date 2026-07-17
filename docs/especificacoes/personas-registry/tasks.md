---
feature: "personas-registry"
type: tasks
title: "Registry unificado de personas e roles — Tasks"
status: draft
updated: "2026-07-17"
created: "2026-07-17"
prefix: "AP"
aliases: ["personas-registry-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — Registry unificado de personas e roles

Plano de implementação em **grupos de tarefa (TG)**, em ordem de dependência, cada um
mapeado a IDs `AP-NNN` do [ears.md](ears.md). **Onda 1 = 3 ondas por TG (Teste → Impl →
Review);** commits semânticos ao fim de cada TG.

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## Pré-requisitos / correções de spec

- Confirmar decisão **D-01** (lib de schema: hand-rolled vs `zod`) antes do TG-02. Esta
  spec recomenda hand-rolled (zero deps; ver `decisions.md`).
- Snapshot do output atual de `agent check roster --json`, `agent check persona
  <role> --json` para todos os 6 papéis, e de `ROSTER`/`ACTORS`/`ROLE_VIEWS` como objetos
  literais — vira o fixture do teste de backward-compat (TG-07).

## FASE 1 — Fundação (aditivo, coexiste com frozen objects)

### TG-01 — `lib/roles.mjs`: registro + `resolveRoles` + projeções  ·  EARS: AP-009, AP-010, AP-013
**Arquivos:** `packages/cli/src/lib/roles.mjs` (novo), `packages/cli/test/roles.test.mjs` (novo)
- [ ] **Test:** `DEFAULT_ROLE_SPECS` cobre os 6 papéis de `ROSTER` + `humano`;
      `project(specs, ['color','claudeAgent','kind'])` devolve shape **igual** ao `ROSTER`
      atual (snapshot); `allRoles()` devolve as mesmas chaves que `new Set([...personas,
      ...actors, ...ROSTER])` no config atual.
- [ ] **Impl:** tipo `RoleSpec`; `DEFAULT_ROLE_SPECS` (um por papel de núcleo, **sem nomes
      reais** — preserva invariante de `personas.mjs`); `resolveRoles(cfg)` com merge
      recursivo de `cfg.agents?.roles` sobre defaults; `getRoleSpec(role, cfg?)`,
      `allRoles(cfg?)`, `project(specs, fields)`. **Pure: nenhum import de config aqui** —
      `cfg` chega injetado (mesmo padrão de `personas.mjs`).
- [ ] **Review:** `roles.mjs` é camada 0 (importável sem config carregado); nenhum nome
      real aparece; `humano` tem `kind:'human'` sem `claudeAgent`/`model`.
Depende de: —

### TG-02 — Schema declarativo para `Persona` e `RoleSpec`  ·  EARS: AP-016, AP-017
**Arquivos:** `packages/cli/src/lib/schema.mjs` (novo) ou estende `roles.mjs`/`personas.mjs`;
`packages/cli/test/schema.test.mjs` (novo)
- [ ] **Test:** schema aceita `.prismanage/config.json` atual (backward-compat, AP-019 do
      f1); rejeita RoleSpec com `kind:'foo'`, Persona sem `name`, Persona com `tokenEnv`
      sem `githubLogin`; modo `light|full` derivado corretamente.
- [ ] **Impl:** descritor declarativo + `validatePersona`/`validateRoleSpec` reescritos
      sobre ele (substitui `personas.mjs:56-64`). Se D-01 = hand-rolled, ~50 linhas; se
      `zod`, adicionar dep e justificar.
- [ ] **Review:** schema cobre **todos** os campos documentados em `prd.md §4`; mensagem
      de erro cita o campo + papel (ex.: `Persona "x" — faltam: name`).
Depende de: TG-01

### TG-03 — Projeções substituem frozen objects  ·  EARS: AP-013, AP-015
**Arquivos:** `packages/cli/src/lib/roster.mjs`, `packages/cli/src/github/lib/actors.mjs`,
`packages/cli/src/lib/context/render.mjs`
- [ ] **Test:** `ROSTER`, `ACTORS`, `ROLE_VIEWS` exportados destes arquivos são **deep
      equal** aos frozen objects pré-refactor (snapshot fixo no teste); `DEFAULT_VIEW =
      ROLE_VIEWS.humano` preservado.
- [ ] **Impl:** `ROSTER = project(resolveRoles(), ['color','claudeAgent','kind'])`;
      `ACTORS = project(..., ['model'])` (null p/ gate/human); `ROLE_VIEWS = project(...,
      ['view'])`. Mantém exports nominais (`getRosterEntry`, `findRoleByClaudeAgent`,
      `renderActor`).
- [ ] **Review:** nenhum import externo quebra (mesma surface de API); `ROLE_VIEWS.humano`
      ainda existe como alias da entrada `humano`.
Depende de: TG-01

## FASE 2 — Migração + override + enums (afeta consumidores)

### TG-04 — Override `agents.roles` no config + ponto de mescla  ·  EARS: AP-011, AP-012
**Arquivos:** `packages/cli/src/github/lib/github.mjs`, `.prismanage/config.json` (schema),
`packages/cli/src/lib/manage-config.mjs` (se validar schema no load)
- [ ] **Test:** add `agents.roles.devops = {color:'teal', claudeAgent:'devops', kind:'llm',
      model:'sonnet'}` ao config → `allRoles()` inclui `devops`; persona só em
      `agents.personas` (sem `agents.roles`) ganha defaults seguros (AP-012).
- [ ] **Impl:** `resolveRoles()` pareado com `resolveActors`/`resolvePersonas` em
      `github.mjs` — ponto único que chama `loadManageConfig()` e injeta no `roles.mjs`
      puro. Documentar bloco `agents.roles` no config (paralelo a `agents.personas`).
- [ ] **Review:** `roles.mjs` permanece puro (cfg injetado); `resolveRoles()` memoiza por
      ref de cfg (igual `resolveActors`); schema roda no load do config.
Depende de: TG-01, TG-02

### TG-05 — Derivar enums em `journal.mjs`/`state.mjs` + fix-hints  ·  EARS: AP-018, AP-019
**Arquivos:** `packages/cli/src/github/sync/journal.mjs`, `packages/cli/src/github/sync/state.mjs`,
`packages/cli/src/setup/run/claude.mjs`
- [ ] **Test:** mensagem de erro para papel inválido lista **todos** os papéis ativos
      (incluindo overrides do config); fix-hint do instalador cita `agents.roles`.
- [ ] **Impl:** trocar literal `"spec-planner, implementor, pr-reviewer, orquestrador,
      humano"` por `Object.keys(allRoles()).join(', ')` em ambos; atualizar fix-hint
      `setup/run/claude.mjs:239` para `'adicione o papel em agents.roles (.prismanage/config.json)'`.
- [ ] **Review:** nenhum outro enum hardcoded de papéis no codebase (grep
      `spec-planner.*implementor.*orquestrador`).
Depende de: TG-01

### TG-06 — Migrar consumidores + remover frozen literals  ·  EARS: AP-010, AP-014
**Arquivos:** `packages/cli/src/agent/check/{persona,roster}.mjs`,
`packages/cli/src/setup/run/claude.mjs` (`rosterColorFor`/`colorDriftOf`),
`packages/cli/src/lib/tokens.mjs` (`checkPersonaTokens`), demais consumidores identificados
- [ ] **Test:** suíte inteira verde (nenhuma regressão); `agent check roster` lista os
      mesmos papéis do snapshot baseline.
- [ ] **Impl:** `agent/check/roster.mjs:27` troca `new Set([...3 fontes])` por
      `allRoles()`; `rosterColorFor` lê de `getRoleSpec(role).color`; onde havia fallback
      `?? null` por papel fora do ROSTER, agora há um `RoleSpec` real.
- [ ] **Review:** remover **definições literais** dos frozen objects (linhas 21-28 de
      `roster.mjs`, 21-27 de `actors.mjs`, 44-50 de `render.mjs`) — só projeções permanecem.
Depende de: TG-03, TG-04, TG-05

## FASE 3 — Cobertura + doc

### TG-07 — Testes de backward-compat + config-only add  ·  EARS: AP-013, AP-014, AP-011, AP-017
**Arquivos:** `packages/cli/test/roles.test.mjs`, `packages/cli/test/personas.test.mjs`,
`packages/cli/test/agent-check-roster.test.mjs` (estender)
- [ ] **Test:** snapshot `ROSTER`/`ACTORS`/`ROLE_VIEWS` antes/depois; add role só via config
      aparece em roster(com cor)/actors/roster/views; schema rejeita kinds/fields inválidos;
      config atual não muda output de `agent check roster --json`.
- [ ] **Impl:** consolidar fixtures; parametrizar sobre a matriz de papéis.
- [ ] **Review:** cobertura de cada `AP-009..019` mapeada a ≥1 caso.
Depende de: TG-06

### TG-08 — Doc: arquitetura do registry + guia "como adicionar papel"
**Arquivos:** `packages/cli/docs/personas-e-versionamento.md` (ou novo
`packages/cli/docs/roles-registry.md`), `.prismanage/config.json` (schema/comment)
- [ ] **Test:** —
- [ ] **Impl:** diagrama do registro + projeções; exemplo de config adicionando `devops`
      (cor+agent+modelo+view); tabela "onde cada atributo mora" atualizada (hoje em
      `personas-e-versionamento.md`).
- [ ] **Review:** exemplo é copy-pastável e válido pelo schema.
Depende de: TG-06

---

## Wave final — dois checkers
- [ ] **Anti-pattern checker** (`packages/cli/src/lib/`): `roles.mjs`/`schema.mjs` são
      camada 0 (sem `loadManageConfig` direto); nenhum nome real no núcleo; `kind` conduz
      os opcionais (ISP).
- [ ] **Bugs checker** (diff inteiro): projeções preservam `null`/`undefined` semântico
      (humano sem cor, gate sem modelo); memoização não vaza entre testes; enums não
      cercam papéis renomeados.

## Definition of Done (feature)
- [ ] Todo requisito `AP-009..019` coberto por teste
- [ ] `cd packages/cli && node --test` verde (sem novas falhas)
- [ ] Snapshot do output de `agent check roster`/`persona` idêntico ao baseline
- [ ] `docs check conventions` verde; `status.md` atualizado; `decisions.md` confirma D-01..D-05

## Rastreabilidade TG → EARS → arquivos

| TG | EARS | Arquivos | Pronto p/ buildar |
|----|------|----------|-------------------|
| TG-01 | AP-009, AP-010, AP-013 | `src/lib/roles.mjs` (novo) | ✅ agora |
| TG-02 | AP-016, AP-017 | `src/lib/schema.mjs` (novo) | 🔒 TG-01 |
| TG-03 | AP-013, AP-015 | `roster.mjs`, `actors.mjs`, `context/render.mjs` | 🔒 TG-01 |
| TG-04 | AP-011, AP-012 | `github/lib/github.mjs`, `.prismanage/config.json` | 🔒 TG-01, TG-02 |
| TG-05 | AP-018, AP-019 | `sync/{journal,state}.mjs`, `setup/run/claude.mjs` | 🔒 TG-01 |
| TG-06 | AP-010, AP-014 | `agent/check/*`, `setup/run/claude.mjs`, `tokens.mjs` | 🔒 TG-03, TG-04, TG-05 |
| TG-07 | AP-011, AP-013, AP-014, AP-017 | `test/roles.test.mjs`, `test/agent-check-roster.test.mjs` | 🔒 TG-06 |
| TG-08 | — | `packages/cli/docs/` | 🔒 TG-06 |

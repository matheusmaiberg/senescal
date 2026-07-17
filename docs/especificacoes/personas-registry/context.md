---
feature: "personas-registry"
type: context
title: "Registry unificado de personas e roles — Contexto"
updated: "2026-07-17"
created: "2026-07-17"
aliases: ["personas-registry-context"]
cssclasses: [spec, spec-context]
tags: [spec, context]
---

# Registry unificado de personas e roles — Contexto para o agente (onboarding)

## Leia primeiro (na ordem)

1. `packages/cli/src/lib/roster.mjs` — o `ROSTER` frozen (6 papéis, `color`/`claudeAgent`/
   `kind`) e `getRosterEntry`/`findRoleByClaudeAgent`. Esta spec **transforma** este mapa
   em projeção de `roles.mjs` (não o elimina).
2. `packages/cli/src/github/lib/actors.mjs` — o `ACTORS` frozen (5 + humano, `role→modelo`)
   + `renderActor` (template da mensagem de erro derivada em AP-018). Override já existe
   via `journal.actors` em `github.mjs:196-200` — **espelhar** este padrão para
   `agents.roles`.
3. `packages/cli/src/lib/context/render.mjs:44-53` — `ROLE_VIEWS` + `DEFAULT_VIEW`; é o
   terceiro frozen object que vira projeção.
4. `packages/cli/src/lib/personas.mjs` — `PERSONAS_DEFAULT = {}`, `validatePersona:56-64`
   (procedural, **alvo da substituição** por schema), `getPersona`/`renderPersonaLabel`.
   Documenta o invariante "núcleo sem nomes reais" que esta spec preserva.
5. `packages/cli/src/github/lib/github.mjs:182-301` — `resolveActors`/`resolvePersonas`/
   `getPersonaForRole`/`resolvePersonaToken`/`resolveCommentIdentity`. Aqui entra
   `resolveRoles()` (ponto de mescla cfg↔núcleo, TG-04).
6. `packages/cli/src/agent/check/roster.mjs:27` — `new Set([...personas, ...actors,
   ...ROSTER])`: o **sintoma canônico** (3 fontes). Vira `allRoles()`.
7. `docs/milestones/agent-pipeline-f1-identidade-nomeada-e-fonte-unica.md` — contexto de f1
   (AP-001..008, já shipposado). As 6 personas vigentes e o split núcleo↔config são herança
   direta; esta spec **continua** AP-009+ e herda as Decisões 1 e 2 de f1.

## Padrão a espelhar

**Par `PERSONAS_DEFAULT` (núcleo, `{}`) ↔ `agents.personas` (config) com `resolvePersonas()`
como ponto único de merge** em `github.mjs:236-240`. O `roles.mjs` replica este modelo:
`DEFAULT_ROLE_SPECS` (núcleo) ↔ `agents.roles` (config) ↔ `resolveRoles(cfg)`. A fronteira
"lib/ puro, cfg injetada" já é o contrato de `roster.mjs`/`personas.mjs`/`actors.mjs`
(cabeçalhos "Camada 0") — manter.

## Glossário do domínio

- **Papel (`role`)** — chave estável (ex.: `spec-planner`, `devops`); aparece em
  `agents.personas`, `agents.roles`, `journal.actors`. Nunca vira nome real no núcleo.
- **`RoleSpec`** — capacidades de um papel: `{color, claudeAgent, kind, model?, view?}`.
  Default em `DEFAULT_ROLE_SPECS`; override em `agents.roles`.
- **`Persona`** — identidade real de um papel: `{name, title?, voice?, githubLogin?,
  email?, tokenEnv?}`. Default `{}`; override em `agents.personas`.
- **`kind`** — enum `llm|gate|human` que rege campos obrigatórios (D-04).
- **Projeção** — view derivada do registro unificado (ROSTER/ACTORS/ROLE_VIEWS são
  projeções, não fontes).
- **Persona leve vs completa** — derivado da presença de `tokenEnv`: leve assina pelo nome
  com `gh auth` do dono; completa posta com PAT próprio (`tokenEnv` exige `githubLogin`).
- **`humano`** — papel canônico especial (`kind:'human'`): sem cor, sem `claudeAgent`,
  sem modelo real (`null` em `ACTORS`); posto pelo dono. Não é persona.

## As 6 personas vigentes (f1)

| `role` | Nome | Cor | `kind` | Modelo |
|---|---|---|---|---|
| orquestrador | Otto Rios | blue | llm | fable |
| spec-planner | Matheus Almeida | cyan | llm | fable |
| test-author | Caio Fontes | orange | llm | (f2) sonnet |
| implementor | Bruno Teixeira | purple | llm | sonnet |
| pr-reviewer | Ravi Salles | red | llm | opus |
| quality-gate | Gil Moraes | green | **gate** | — |

## Invariantes inquebráveis

- **Núcleo sem nomes reais** — `DEFAULT_ROLE_SPECS` e `PERSONAS_DEFAULT` nunca contêm
  nomes/credenciais (herança de `personas.mjs:5-9`, Decisão 1 de f1).
- **`roles.mjs` é camada 0** — sem `loadManageConfig` direto; `cfg` chega **injetado** de
  `github.mjs`. Mesmo contrato de `roster.mjs`/`personas.mjs`/`actors.mjs` (cabeçalhos
  "Camada 0").
- **Backward-compat absoluto** — config de hoje = mesmo output em todo consumidor
  (AP-014). Nenhum teste da suíte atual quebra.
- **`kind` fecha o enum** — só `llm|gate|human`; qualquer outro valor é rejeitado pelo
  schema (AP-017), nunca aceito silenciosamente.
- **Projeções preservam shape** — `ROSTER`/`ACTORS`/`ROLE_VIEWS` exportam os mesmos
  campos/valores (snapshot em TG-07); callers não migraram a API.

## Do / Don't

- ✅ Espelhar o par `PERSONAS_DEFAULT` ↔ `agents.personas` ↔ `resolvePersonas()` ao desenhar
  `DEFAULT_ROLE_SPECS` ↔ `agents.roles` ↔ `resolveRoles()`.
- ✅ Validar com o bin LOCAL: `node packages/cli/bin/prismanage.mjs agent check roster --json`.
- ✅ Colher o snapshot de `ROSTER`/`ACTORS`/`ROLE_VIEWS` **antes** de tocar nos frozen
  objects (fixture de backward-compat, TG-07).
- ❌ **Não** adicionar papéis novos no refactor — `test-author`/`quality-gate` viram
  artefatos em f2/f3 (esta spec só dá o registro que eles consumirão).
- ❌ **Não** fundir `RoleSpec` e `Persona` num tipo (D-03); mantê-los paralelos.
- ❌ **Não** importar `loadManageConfig` dentro de `lib/roles.mjs` (camada 0).
- ❌ **Não** adicionar `zod`/`ajv` sem re-abrir D-01 no PR.

## Comandos úteis

- Suite do pacote: `cd packages/cli && node --test`
- Um arquivo: `cd packages/cli && node --test test/roles.test.mjs`
- Gate de specs: `node packages/cli/bin/prismanage.mjs docs check conventions`
- Reprodução do sintoma canônico: `node packages/cli/bin/prismanage.mjs agent check roster`
  — hoje lista papéis da união de 3 fontes; após refactor, vem de `allRoles()`.
- Snapshot de output (baseline p/ TG-07):
  `node packages/cli/bin/prismanage.mjs agent check roster --json > /tmp/roster-baseline.json`

## Links externos

- f1 milestone doc — `docs/milestones/agent-pipeline-f1-identidade-nomeada-e-fonte-unica.md`
  (não é URL externa, mas é leitura obrigatória de contexto).

## Fonte de verdade

A definição de `RoleSpec` e do schema vive em **`packages/cli/src/lib/roles.mjs`** e
**`packages/cli/src/lib/schema.mjs`** (a criar). Os frozen objects em `roster.mjs`/
`actors.mjs`/`render.mjs` tornam-se **projeções** — eles permanecem exports públicos (API
estável), mas deixam de ser a definição. Quando esta spec e o código divergirem após a
implementação, o contrato vivo é `lib/roles.mjs`.

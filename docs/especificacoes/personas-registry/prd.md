---
feature: "personas-registry"
type: prd
title: "Registry unificado de personas e roles (sempre expansível)"
status: draft
owner: "Matheus Maiberg"
updated: "2026-07-17"
created: "2026-07-17"
scope: "packages/cli/src/lib/roles.mjs (novo) + lib/{personas,roster}.mjs + github/lib/{actors,github}.mjs + lib/context/render.mjs + github/sync/{journal,state}.mjs + setup/run/claude.mjs + agent/check/{persona,roster}.mjs + .prismanage/config.json (schema agents.roles)"
aliases: ["personas-registry-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Registry unificado de personas e roles

O sistema de papéis do prismanage está **fragmentado em 3 registries frozen e divergentes**
(`ROSTER`/`ACTORS`/`ROLE_VIEWS`), com **cor trancada em código** e **enums de erro
hardcoded sujeitos a drift**. Esta feature os unifica num único `RoleSpec` por papel —
default em código + override por config + validação por schema declarativo — de modo que
**adicionar um papel de 1ª classe vire uma entrada de config, zero diff em código**,
preservando comportamento atual (projeções reproduzem os 3 frozen objects de hoje).

## 1. Problema e contexto

A fase **agent-pipeline/f1** (AP-001..008, PR #155) shipposou `lib/roster.mjs` (cor/
`claudeAgent`/`kind`) + o modo-leve de personas em 5 consumidores + 6 personas reais no
config. Resolveu a fragmentação *da cor*, mas deixou o sistema de papéis com **3 listas
paralelas e divergentes** — cada uma dona de um atributo, nenhuma fonte única de "quais
papéis existem":

| Registry | Arquivo | Papéis | Dono de | Override por config? |
|---|---|---|---|---|
| `ROSTER` | `packages/cli/src/lib/roster.mjs:21-28` | **6** (orquestrador/spec-planner/test-author/implementor/pr-reviewer/quality-gate) | `color`, `claudeAgent`, `kind` | ❌ frozen |
| `ACTORS` | `packages/cli/src/github/lib/actors.mjs:21-27` | **5 + humano** | `modelo` | ✅ via `journal.actors` (github.mjs:196-200) |
| `ROLE_VIEWS` | `packages/cli/src/lib/context/render.mjs:44-50` | **5 + humano** | recorte `{order, tail}` por papel | ❌ frozen |

**Identidade** (`PERSONAS_DEFAULT` + `agents.personas`, merged em `resolvePersonas()`
github.mjs:236-240) já é desacoplada e bem comportada; o problema é o ** Trio de role-registries**.

### Sintomas verificáveis no código real

1. **Listas divergentes** — `test-author`/`quality-gate` estão no `ROSTER` mas **não** no
   `ACTORS` nem no `ROLE_VIEWS`; `humano` está nos dois últimos mas **não** no `ROSTER`.
   Não existe enum canônico de "papéis do sistema".
2. **União manual de 3 fontes** para listar papéis — `agent/check/roster.mjs:27` faz
   literalmente `new Set([...Object.keys(personas), ...Object.keys(actors), ...Object.keys(ROSTER)])`.
   Toda adição de papel exige tocar 2-3 destes mapas.
3. **Cor trancada em código** — `ROSTER` é `Object.freeze`. Uma persona nova (só no
   `agents.personas`) aparece no `agent check roster` **sem cor** (`getRosterEntry(role)?.color ?? null`).
   Para ter cor, edita-se `lib/roster.mjs`.
4. **Enums hardcoded com drift silencioso** — `github/sync/journal.mjs:65` e
   `github/sync/state.mjs:82` carregam a string literal
   `"spec-planner, implementor, pr-reviewer, orquestrador, humano"` como lista de papéis
   válidos. Adicionar um papel não atualiza essa string → usuário recebe lista obsoleta.
5. **Fix-hint aponta para código** — `setup/run/claude.mjs:239` emite
   `'adicione o agent ao ROSTER (lib/roster.mjs) com a cor esperada'`: o instalador manda o
   usuário editar o núcleo publicado do CLI quando um template diverge — o que fere o
   invariante "núcleo nunca conhece nomes/projetos específicos".
6. **Validação procedural** — `validatePersona` (`personas.mjs:56-64`) só checa `name`
   obrigatório + o invariante `tokenEnv→githubLogin`. Não tipa, não valida `RoleSpec`,
   não escala para novos campos.

### Custo bipolar de adicionar persona hoje

- **Leve** (só `name`) = **config-only**, zero código (f1 funcionou).
- **1ª classe** (cor + agent + view + modelo) = editar `ROSTER` + `ACTORS` +
  (opcional) `ROLE_VIEWS` + criar template `.md` + atualizar **2 mensagens hardcoded**.
  Ordens de magnitude mais caro.

## 2. Objetivos e não-objetivos

**Objetivos (critério mensurável):**

- ✅ **1 fonte da verdade** para "quais papéis existem" — `allRoles()` deriva tudo.
- ✅ **Adicionar papel de 1ª classe = 1 entrada em `agents.roles` do config**, **0
  arquivos de código** alterados (cor + `claudeAgent` + `kind` + `model` + `view` via config).
- ✅ **Projeções reproduzem o behavior atual** — `ROSTER`/`ACTORS`/`ROLE_VIEWS` viram
  *views* do registro unificado; nenhum consumidor muda output (snapshot de 758+ testes verde).
- ✅ **Schema declarativo** valida `Persona` e `RoleSpec` (tipos + invariantes),
  substituindo `validatePersona` procedural.
- ✅ **Enums derivados** — mensagens de erro usam `Object.keys(allRoles()).join(', ')`,
  auto-mantidas.

**Não-objetivos (⛔):**

- ⛔ **Não adicionar papéis novos** (é refactor; `test-author` vira `.md` próprio em f2,
  `quality-gate` vira nó `sh()` em f3 — ver roadmap de f1).
- ⛔ **Não mudar `agents.personas`** (schema de identidade já está estabilizado pelo f1).
- ⛔ **Não unificar `Persona` e `RoleSpec` num só tipo** — permanecem complementares
  (RoleSpec = capacidades; Persona = identidade). Ver D-03.
- ⛔ **Não adicionar `label:`/autoria git por persona** (isso é f4 do agent-pipeline).
- ⛔ **Não quebrar backward-compat** — config de hoje deve produzir o mesmo behavior.

## 3. Estado atual (factual, com base no código)

- **3 registries frozen e divergentes** (ROSTER:6 / ACTORS:5+humano / ROLE_VIEWS:5+humano).
- **1 registry de identidade já saudável** — `resolvePersonas()` mescla `agents.personas`
  sobre `PERSONAS_DEFAULT` (`{}`); `validatePersona` procedural cobre o essencial.
- **~18 consumidores**, **todos lookup-based** (sem switch/if por role): `getRosterEntry`/
  `findRoleByClaudeAgent` (roster.mjs), `renderActor`/`resolveActors` (actors.mjs/github.mjs),
  `getPersona`/`renderPersonaLabel` (personas.mjs), `getPersonaForRole`/`resolvePersonaToken`/
  `resolveCommentIdentity` (github.mjs), `renderForRole` (render.mjs), `rosterColorFor`/
  `colorDriftOf` (setup/run/claude.mjs), `checkPersonaTokens` (tokens.mjs), `agent check
  persona/roster`, e os 4 plugins de `sync` (journal/state/comment/review) via
  `resolveCommentIdentity`.
- **2 strings de enum hardcoded** (`journal.mjs:65`, `state.mjs:82`).
- **1 fix_hint hardcoded** (`setup/run/claude.mjs:239`).
- **Zero dependências de validação** no pacote (`zod`/`ajv`/`joi` ausentes em
  `packages/cli/package.json`).

## 4. Solução proposta

Registro unificado em `packages/cli/src/lib/roles.mjs`, **paralelo** a `personas.mjs`
(não fundido). Os 3 frozen objects viram **projeções** do registro:

```
                    ┌─────────────────────────────────────────┐
   config           │  agents.roles  (override, opcional)     │
   (.prismanage/)   └──────────────────┬──────────────────────┘
                                        │ merge recursivo
                                        ▼
   núcleo     ┌─────────────────────────────────────────────────┐  (lib/roles.mjs)
   (código)   │  DEFAULT_ROLE_SPECS + resolveRoles(cfg)          │
              │  RoleSpec := { color, claudeAgent, kind, model,  │
              │               view, ... }     kind ∈ llm|gate|human │
              └─────────────┬───────────────────────────────────┘
                            │ project(fields)
              ┌─────────────┼─────────────┬─────────────────────┐
              ▼             ▼             ▼                     ▼
         ROSTER         ACTORS       ROLE_VIEWS            allRoles()
       (cor, agent,    (role→modelo)  (role→{order,       (enum derivado
        kind)                           tail})              p/ erros)
```

- **`lib/roles.mjs`** (novo) — `DEFAULT_ROLE_SPECS` (um `RoleSpec` por papel de núcleo) +
  `resolveRoles(cfg)` (merge recursivo de `cfg.agents.roles` sobre defaults) +
  `getRoleSpec(role)` / `allRoles()` + `project(specs, fields)`.
- **Projeções substituem os 3 frozen** — `ROSTER = project(roles, ['color','claudeAgent','kind'])`,
  `ACTORS = project(roles, ['model'])` (com `null` para `kind:'human'`/`kind:'gate'`),
  `ROLE_VIEWS = project(roles, ['view'])` + fallback `DEFAULT_VIEW`.
- **`kind` ∈ `llm|gate|human`** formaliza a segregação de capacidades (ISP): `gate` e
  `human` **não precisam** de `model`/`claudeAgent` (campos opcionais por kind).
- **Schema declarativo** substitui `validatePersona` (ver D-01 para escolha da lib):
  valida `Persona` (`name` obrigatório; `title/voice/githubLogin/email/tokenEnv` opcionais;
  modo light|full derivado de `tokenEnv`) e `RoleSpec`.
- **Override por config** — `agents.roles` é **paralelo** a `agents.personas` (não
  fundido — ver D-03). Adicionar papel de 1ª classe = entrada em `agents.roles`.
- **Enums derivados** — `journal.mjs`/`state.mjs` usam `Object.keys(allRoles())`.
- **Fix-hints apontam para config** — `setup/run/claude.mjs:239` referencia `agents.roles`
  em vez de "editar ROSTER".

**Padrão do repo a espelhar:** o par `PERSONAS_DEFAULT` (núcleo) ↔ `agents.personas`
(config) com `resolvePersonas()` como ponto único de merge — `roles.mjs` replica esse
modelo (defaults ↔ `agents.roles` ↔ `resolveRoles()`).

## 5. Requisitos

Funcionais e não-funcionais (determinismo, backward-compat, zero-regression) detalhados em
[ears.md](ears.md) (`AP-009..019`). Continua a numeração do agent-pipeline (f1 = AP-001..008).

## 6. Decisões pendentes (💬)

- **D-01 (schema):** `zod` vs JSON-schema vs hand-rolled descriptor — esta spec recomenda
  hand-rolled (ver `decisions.md` D-01), mas a escolha final é do implementador + revisor.
- **Posicionamento (D-05):** esta feature é **feature própria** ou **f4 do agent-pipeline**?
  A roadmap de f1 coloca "unificação" em f4, mas o escopo ali é mais largo (autoria git +
  workflows). Recomendação: feature própria, citada por f4 quando chegar.

## 7. Fases de entrega

Único esforço incremental, 3 ondas (cada uma produz snapshot de testes verde):

1. **Fundação** (TG-01..TG-03) — `lib/roles.mjs` + schema + projeções; coexiste com frozen
   objects ativos (ninguém migrado ainda). Aditivo, seguro.
2. **Migração** (TG-04..TG-06) — override no config, migrar consumidores, derivar enums,
   remover frozen objects; fix-hints apontam p/ config.
3. **Cobertura** (TG-07..TG-08) — testes de snapshot backward-compat + doc.

## 8. Riscos e mitigações

| Risco | Mitigação |
|---|---|
| Regressão em `agent check roster/persona` (output muda) | Snapshot do output atual antes/depois (TG-07) |
| `resolveRoles()` quebra invariantes de camada (importar config em `lib/`) | `roles.mjs` fica puro (defaults só); `resolveRoles(cfg)` recebe cfg INJETADO (não chama `loadManageConfig`); o ponto de mescla fica em `github/lib/github.mjs` como `resolvePersonas` já faz |
| Schema rejeita config de hoje (falso positivo) | Teste de backward-compat: `.prismanage/config.json` atual passa limpo pelo schema (AP-019) |
| Performance — projeções recalculadas em toda chamada | `resolveRoles()` memoiza por `cfg` reference (igual ao cache implícito de `resolveActors`) |
| Adicionar dep (zod) incha o CLI publicado | Preferir hand-rolled (D-01); se zod, justificar no PR |

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md)

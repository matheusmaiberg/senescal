# Arquitetura — workflows determinísticos v2

> Resumo executivo da arquitetura-alvo do milestone #29. O inventário completo
> (14 instructions, 8 schemas, 5 workflows, 6 agents) e o plano de migração
> detalhado vivem em `docs/milestones/workflows-v2-migration-map.md`.
>
> **Milestone:** #29 — workflows-deterministicos-v2
> **Umbrella:** #348
> **Issue original:** #352 (F1-doc) · **F2-doc:** #354 · **F3-doc:** #356 · **F4-doc:** #358 · **F5-doc:** #360
> **Autor:** Bruno Teixeira (implementor)
> **Atualizado em:** 2026-08-02 (F5 — cleanup final e migration guide)

## Seção 1: Visão geral

**Objetivo do milestone #29:** tornar os workflows do senescal determinísticos
e livres de duplicação, com três pilares: **personas** nomeadas (identidade de
papel com herança), **instructions** como fonte única de prompts (nada de
strings inline nos workflows) e **schemas** centralizados (uma definição, um
validador). A infraestrutura base foi criada na F0 (`.claude/workflows/lib/`) e
**migrada na F1** (#351) — todos os 5 workflows agora consomem a lib
compartilhada, eliminando a duplicação de schemas, prompts e helpers.

**Mapeamento completo:** [`docs/milestones/workflows-v2-migration-map.md`](../../milestones/workflows-v2-migration-map.md)
(inventário por arquivo, tabela de duplicações com 28+ entradas, ordem de
migração F1-F5).

**Estado atual:**
- **F0** (#349) ✅ — Mapeamento de migração (14 instructions, 8 schemas, 5 workflows)
- **F0-doc** (#350) ✅ — Documentação do mapeamento (este arquivo)
- **F1** (#351) ✅ — Migração dos workflows pra lib (zero inline)
- **F1-doc** (#352) ✅ — Documentação da migração
- **F2** (#353) ✅ — Reorganização de instructions em subpastas por ação
- **F2-doc** (#354) ✅ — Documentação da reorganização
- **F3** (#355) ⏳ — Personas com extends (código; contrato documentado abaixo)
- **F3-doc** (#356) ✅ — Documentação do contrato de personas (PR #390 merged)
- **F4** (#357) ⏳ — Recipes (código; contrato documentado abaixo)
- **F4-doc** (#358) ✅ — Documentação do contrato de recipes (PR #391 merged)
- **F5** (#359) ⏳ — Cleanup final (contrato documentado abaixo)
- **F5-doc** (#360) 🔄 — Documentação do cleanup e migration guide

## Seção 2: Arquitetura implementada (pós-F1)

### Instructions — fonte única de prompts

**Local:** `.claude/workflows/lib/instructions.mjs`

Os workflows não declaram mais prompts inline. Cada instruction é um arquivo
`.md` em `.claude/instructions/` com frontmatter próprio (metadados) e corpo em
markdown (template). O loader lê, parseia, renderiza e cacheia em memória.

**API:**
```javascript
import { loadInstruction, getInstructionMeta, listInstructions } from './lib/instructions.mjs'

// Renderiza instruction com vars (valida vars.required)
const prompt = await loadInstruction('executor', { task, context, packetBlock })

// Retorna só o frontmatter (meta) — útil p/ decidir agentType/isolation
const meta = await getInstructionMeta('executor')
// meta.agents = 'github-implementor'
// meta.isolation = 'worktree'

// Lista todas as instructions disponíveis (nomes sem .md)
const all = await listInstructions()
```

**Formato do .md:**
```markdown
---
name: executor
version: 1
vars.required: task
vars.optional: context, issue, packetBlock
agents: github-implementor
isolation: worktree
---
<corpo em markdown com placeholders {{var}}, {{#if}}, {{#each}}>
```

**Frontmatter:**
- Dotted keys (`vars.required`) → expandidos p/ objetos aninhados (`meta.vars.required`)
- Valores: string | number | boolean | array inline `[a, b, c]`
- Comentários no frontmatter: linhas começando com `#` são ignoradas
- Arrays vazios: `[]` → []

**Template engine** (`.claude/workflows/lib/template.mjs`):
- `{{var}}` — interpolação simples
- `{{#if var}}...{{/if}}` — bloco condicional
- `{{#each items}}...{{/each}}` — iteração

**Validação:**
- `vars.required` ausente/vazio → throw (caller passou vars errado)
- `.md` sem frontmatter válido → throw (arquivo mal-formado)
- Placeholders no corpo que não correspondem a vars → NÃO são erro (viram vazio)

### Schemas — fonte única de validação

**Local:** `.claude/workflows/lib/schemas.mjs`

Os workflows não declaram mais schemas inline (JSON Schema / Zod). Cada schema
é um objeto JSON Schema válido (draft 7 subset) — o Agent SDK os aceita direto
no parâmetro `schema` de `agent()`.

**Schemas canônicos:**
```javascript
import {
  REVIEW_SCHEMA,      // review de PR (verdict, bugs, summary, message?)
  EXECUTION_SCHEMA,   // retorno do executor (branch, commits, files_changed)
  IMPL_SCHEMA,        // retorno do implementor (ok, branch, commits, files_changed)
  GEN_SCHEMA,         // geração de milestone (milestone_number, title)
  PLAN_SCHEMA,        // criação de issues-playbook (umbrella_issue, issues)
  VERIFY_SCHEMA,      // verificação de cobertura (ears_ok, playbook_ok, queue_ready)
  DISCOVERY_SCHEMA,   // descoberta de milestone + issues
  classifySchema,     // factory: schema de classificação de papel (enum dinâmico)
  extendSchema,       // helper: composição de schemas (união de required/properties)
} from './lib/schemas.mjs'
```

**Regra de nomeação:** `<CONTEXTO>_SCHEMA`. Variações usam `extendSchema(base, extra)`:
```javascript
// IMPL com issue_number obrigatório (implement-milestone-issues)
const IMPL_WITH_ISSUE = extendSchema(IMPL_SCHEMA, { required: ['issue_number'] })
```

**Factory `classifySchema(roles)`:** enum dinâmico construído em runtime a partir
do roster de papéis de implementor. Cada chamada produz o schema com os papéis
disponíveis naquele momento.

**Drifts resolvidos na F1:**
- `message` em `REVIEW_SCHEMA` promovido a opcional (antes só na cópia do senescal-task)
- `extendSchema` criado p/ variações (antes cada workflow re-declarava)

### Helpers compartilhados

**`lib/cli.mjs`** — adapter único para invocar o CLI `senescal`:
```javascript
import { runSenescal } from './lib/cli.mjs'

// Roda senescal <args> --json e retorna payload parseado
const result = await runSenescal(['github', 'sync', 'push'], { dryRun: false })
```
Resolução do entrypoint: `npm root -g` + `@senescal/cli/bin/senescal.mjs`.
Spawn via `node` (portável, evita shim `.cmd` do Windows).

**`lib/packet.mjs`** — helper p/ montar bloco de auto-carga de contexto por papel:
```javascript
import { packetBlock } from './lib/packet.mjs'

// Monta bloco markdown p/ subagente carregar contexto via senescal github check packet
const block = packetBlock(issueRef, 'pr-reviewer', { repo: 'owner/repo' })
// Retorna '' se issueRef falsy (workflow sem issue vinculada)
```

**`lib/parsers.mjs`** — parsers puros (safeJsonParse, firstResult, readIssueNumber, readBranch, readPrNumber).

**`lib/template.mjs`** — motor de template (renderTemplate) usado pelo loader de instructions.

### Diagrama de dependências

```
workflows/*.mjs
  ├──→ lib/schemas.mjs          (REVIEW_SCHEMA, IMPL_SCHEMA, EXECUTION_SCHEMA, ...)
  ├──→ lib/instructions.mjs     (loadInstruction, getInstructionMeta)
  │    └──→ lib/template.mjs    (renderTemplate)
  ├──→ lib/cli.mjs              (runSenescal)
  │    └──→ lib/parsers.mjs     (safeJsonParse)
  ├──→ lib/packet.mjs           (packetBlock)
  └──→ lib/parsers.mjs          (firstResult, readIssueNumber, readBranch, readPrNumber)
```

### Workflows migrados (5/5)

| Workflow | Imports da lib |
|---|---|
| **agent-task.mjs** | `EXECUTION_SCHEMA`, `REVIEW_SCHEMA`, `loadInstruction`, `getInstructionMeta`, `packetBlock` |
| **senescal-task.mjs** | `IMPL_SCHEMA`, `REVIEW_SCHEMA`, `classifySchema`, `loadInstruction`, `getInstructionMeta`, `runSenescal`, parsers |
| **implement-milestone-issues.mjs** | `IMPL_SCHEMA`, `REVIEW_SCHEMA`, `DISCOVERY_SCHEMA`, `classifySchema`, `extendSchema`, `loadInstruction`, `runSenescal`, parsers |
| **plan-milestone.mjs** | `GEN_SCHEMA`, `PLAN_SCHEMA`, `VERIFY_SCHEMA`, `DISCOVERY_SCHEMA`, `loadInstruction` |
| **review-open-prs.mjs** | `REVIEW_SCHEMA`, `loadInstruction`, `packetBlock` |

**Resultado:** zero schemas/prompts/helpers inline. Mudança de contrato vira um
único edit em `lib/schemas.mjs` ou `lib/instructions.mjs`, não 5 edits em 5 workflows.

### Instructions — organização por subpastas (pós-F2)

A F2 (#353) reorganizou `.claude/instructions/` de diretório plano
(14 arquivos `.md` soltos) em **4 subpastas por categoria de ação**. Cada
subpasta agrupa instructions que servem a mesma fase do ciclo de vida de uma
issue, e o nome da subpasta é o tipo de ação que o agente vai executar.

```
.claude/instructions/
├── classify/           (1 instruction — roteamento de papel)
│   └── classifier.md
├── implement/          (4 instructions — execução de código)
│   ├── executor.md
│   ├── issue-fixer.md
│   ├── issue-implementor.md
│   └── pipeline-implementor.md
├── plan/               (5 instructions — planejamento e descoberta)
│   ├── discover-milestone.md
│   ├── generate-milestone.md
│   ├── issue-replanner.md
│   ├── planner.md
│   └── verify-plan.md
└── review/             (4 instructions — revisão de diff/PR)
    ├── branch-reviewer.md
    ├── code-reviewer-task.md
    ├── pr-reviewer.md
    └── pr-reviewer-publish.md
```

**Princípio da categorização:** o nome da subpasta = verbo da ação
(`classify`, `implement`, `plan`, `review`). Ao bater o olho no path, sabe-se
em que fase do ciclo a instruction atua — sem precisar ler o conteúdo. Isso
também prepara o terreno pra F3 (personas por subpasta) e F4 (recipes que
orquestram atômicos de cada categoria).

**Compatibilidade com o loader:** a API pública de `lib/instructions.mjs`
**não mudou**. `loadInstruction('executor')`, `getInstructionMeta()` e
`listInstructions()` continuam funcionando com o nome do arquivo (sem path)
— o loader já fazia busca recursiva desde a F0 (`walkDir` em
`buildInstructionIndex()`). A F2 só mudou a organização no disco; o contrato
de consumo permanece `name → prompt`.

#### Frontmatter por categoria (schema de cada instruction)

Cada instruction declara no frontmatter as vars que precisa e o agent que a
consome. A F2 não mudou o formato do frontmatter — só consolidou a convenção
de quais campos cada categoria usa:

| Campo | Significado | Obrigatório em |
|---|---|---|
| `name` | identificador da instruction (basename do `.md`) | todas |
| `version` | versão do contrato (bump quando mudar `vars.required`) | todas |
| `vars.required` | vars que o caller PRECISA passar (throw se ausente) | todas |
| `vars.optional` | vars que o caller PODE passar (viram vazio se omitidas) | todas |
| `agents` | agentType canônico pro Agent SDK (`github-implementor`, `pr-reviewer`, `spec-planner`) | classify, implement, review |
| `isolation` | modo de isolamento (`worktree` quando a instruction edita arquivos) | implement |

**Registry completo (14 instructions, pós-F2):**

| Subpasta | Instruction | `agents` | `isolation` | `vars.required` |
|---|---|---|---|---|
| **classify/** | `classifier` | — | — | `rolesList`, `issueTitle` |
| **implement/** | `executor` | `github-implementor` | `worktree` | `task` |
| | `issue-fixer` | `github-implementor` | — | `issueNumber`, `branch`, `repo`, `bugsJson` |
| | `issue-implementor` | `github-implementor` | — | `task`, `issueNumber`, `branch` |
| | `pipeline-implementor` | `github-implementor` | — | `issueNumber`, `issueTitle`, `workdir`, `repo` |
| **plan/** | `discover-milestone` | — | — | `repo` |
| | `generate-milestone` | — | — | `feature`, `fase` |
| | `issue-replanner` | `spec-planner` | — | `feature`, `fase`, `milestoneNumber`, `problems`, `umbrellaIssue`, `issuesList` |
| | `planner` | `spec-planner` | — | `feature`, `fase`, `milestoneNumber`, `milestoneTitle` |
| | `verify-plan` | — | — | `milestoneNumber`, `issuesList` |
| **review/** | `branch-reviewer` | `pr-reviewer` | — | `branch`, `issueNumber`, `workdir`, `repo` |
| | `code-reviewer-task` | `pr-reviewer` | — | `task`, `summary`, `branch`, `filesChanged`, `commits` |
| | `pr-reviewer` | `pr-reviewer` | — | `prNumber`, `prTitle`, `branch`, `repo`, `diffCmd` |
| | `pr-reviewer-publish` | `pr-reviewer` | — | `prNumber`, `branch`, `issueNumber` |

**Convenção de isolation:** só `executor` (agent-task) declara `isolation:
worktree` — é a única instruction que roda agente que edita arquivos de
produção sem supervisão. As outras ou rodam em worktree já garantida pelo
workflow (ex.: `issue-implementor` via `agent-task`) ou são read-only
(planner, classifier, reviewer que só posta comentário).

### Personas — identidade com herança (F3 — contrato)

> **Nota:** a F3 (#355) ainda não foi implementada. Esta seção documenta o
> **contrato** da arquitetura de personas — o que a implementação deve entregar.
> Se houver ajustes menores na implementação real, o revisor aponta no PR da
> F3-doc e esta seção é atualizada.

A F3 separa **identidade** (persona: nome, tom, preâmbulo) de **capabilities**
(agent: tools, model defaults, isolation). Antes da F3, `.claude/agents/*.md`
fazia os dois papéis — o que impedia reuso (dois implementadores com o mesmo
conjunto de tools mas tom diferente) e tornava difícil mudar só o tom.

#### Estrutura de diretórios (alvo)

```
.claude/personas/
├── _base/
│   └── default.md         # persona canônica (todos herdam)
├── implementor/
│   └── <nome>.md          # persona concreta do implementor
├── reviewer/
│   └── <nome>.md          # persona concreta do reviewer
└── planner/
    └── <nome>.md          # persona concreta do planner
```

#### Formato do .md de persona

```markdown
---
name: <nome-da-persona>
version: 1
extends: _base/default     # opcional; default é _base/default
role: <papel>              # implementor | reviewer | planner
tone: <estilo>             # ex.: "crítico e direto", "didático"
preamble: |
  <texto que vai no início do prompt renderizado>
---
```

**Frontmatter:**
- `name` — identificador da persona (basename do `.md`)
- `version` — versão do contrato (bump quando mudar campos)
- `extends` — path relativo da persona base (default: `_base/default`). Ausente
  = herda de `_base/default`.
- `role` — papel canônico (`implementor`, `reviewer`, `planner`)
- `tone` — estilo de comunicação (informativo, usado pelo agent pra calibrar)
- `preamble` — texto multilinha que o workflow injeta no início do prompt

#### Semântica de `extends`

Herança **rasa** de campos: a persona concreta sobrepõe os campos que declara;
campos não declarados vêm da base. Arrays **não** são mergeados — a concreta
substitui inteiramente.

```
base (default.md):       { tone: "profissional", preamble: "Você é..." }
concreta (matheus.md):   { tone: "direto" }
→ resolvida:             { tone: "direto", preamble: "Você é..." }
```

**Conflito de tipo:** se a base define `tone` como string e a concreta tenta
sobrescrever com array, `resolvePersona()` deve throw (mesma lógica do
`parseInstruction` pra dotted keys).

#### Resolução em runtime

```javascript
import { resolvePersona } from './lib/personas.mjs'

const persona = await resolvePersona('matheus')
// persona = { name: 'matheus', role: 'implementor', tone: 'direto',
//             preamble: 'Você é Matheus, implementador focado em...' }
```

- Cache em memória (Map), igual `instructions.mjs` — re-leitura só após
  `_clearCache()` (exposto pra testes).
- Busca recursiva em `.claude/personas/` pelo nome (sem path).
- `resolvePersona()` lê a concreta → lê a base → merge (concreta sobrepõe) →
  retorna `{name, role, tone, preamble}`.

#### Integração com instructions

Instructions de implementor/reviewer já têm `{{#if personaPreamble}}` no
template (ex.: `issue-implementor.md`). O workflow:

1. Resolve a persona do agent via `resolvePersona(agentPersonaName)`
2. Passa `personaPreamble: persona.preamble` pro `loadInstruction()`
3. O template injeta o preamble no início do prompt renderizado

Assim a mesma instruction pode ser consumida por personas diferentes — o tom
vem da persona, não da instruction.

#### ADR: dupla fonte de verdade (agents vs personas)

| Camada | Arquivo | Declara |
|---|---|---|
| **Capabilities** | `.claude/agents/*.md` | tools, model defaults, isolation, agentType |
| **Identidade** | `.claude/personas/**/*.md` | nome, tom, preâmbulo, role |

O Agent SDK compõe os dois em runtime: o agent template carrega as
capabilities; o workflow injeta a persona (preamble + role) no prompt. Agents
continuam existindo como definição de capability — personas adicionam a
camada de identidade por cima.

**Motivo da separação:** reuso. Dois implementadores podem compartilhar o
mesmo agent (`github-implementor` — mesmas tools) mas ter personas diferentes
(`matheus` = direto, `cleverson` = didático). Mudar o tom = mudar a persona,
não o agent.

#### Diagrama atualizado (pós-F2 + F3-alvo)

```
.claude/instructions/              (source of truth dos prompts)
├── classify/  ──→ classifier        (decide agentType por issue)
├── implement/ ──→ executor          (agent-task: task única)
│                issue-implementor   (senescal-task: issue específica)
│                issue-fixer         (senescal-task: fix pós-review)
│                pipeline-implementor (implement-milestone-issues: lote)
├── plan/      ──→ planner           (spec-planner: issue-playbook)
│                issue-replanner     (re-especificação após reprovação)
│                discover-milestone  (descobre fila + milestone)
│                generate-milestone  (gera milestone da spec)
│                verify-plan         (valida ears + playbook + queue)
└── review/    ──→ pr-reviewer       (review de PR aberto)
                 pr-reviewer-publish (review + posta comentário)
                 branch-reviewer     (review de branch sem PR)
                 code-reviewer-task  (review de tarefa agent-task)

workflows/*.mjs ──→ lib/instructions.mjs (loader recursivo)
                  lib/personas.mjs     (resolvePersona — merge base+concreta)
                  lib/schemas.mjs        (schemas centralizados)
                  lib/cli.mjs            (adapter senescal)
                  lib/packet.mjs         (bloco de auto-carga)
                  lib/parsers.mjs        (parsers puros)
                  lib/template.mjs       (render {{var}}, {{#if}}, {{#each}})

.claude/personas/  (source of truth da identidade)
├── _base/default.md    (persona canônica — todos herdam)
├── implementor/*.md    (personas concretas do implementor)
├── reviewer/*.md       (personas concretas do reviewer)
└── planner/*.md        (personas concretas do planner)
```

### Recipes — composição de atômicos (F4 — contrato)

> **Nota:** a F4 (#357) ainda não foi implementada. Esta seção documenta o
> **contrato** da arquitetura de recipes — o que a implementação deve entregar.

Os 5 workflows atuais (`agent-task`, `senescal-task`,
`implement-milestone-issues`, `plan-milestone`, `review-open-prs`) misturam
lógica de orquestração com lógica de fase única. A F4 decompõe em:

- **Atômicos** (`.claude/workflows/atomic/`) — 1 workflow por fase (execute,
  review, plan, classify). Cada atômico exporta `run(vars) → { ok, outputs }`.
- **Recipes** (`.claude/workflows/recipes/`) — orquestradores que compõem
  atômicos numa sequência declarativa. Não declaram lógica de fase — só
  encadeiam.

#### Estrutura de diretórios (alvo)

```
.claude/workflows/
├── atomic/                  (workflows de uma fase)
│   ├── execute.mjs          (agente executa tarefa)
│   ├── review.mjs           (agente revisa diff/PR)
│   ├── plan.mjs             (agente planeja/specifica)
│   └── classify.mjs         (agente classifica papel)
├── recipes/                 (orquestradores compostos)
│   ├── agent-task.mjs       (execute + review)
│   ├── senescal-task.mjs  (classify + plan + execute + review + fix)
│   └── implement-milestone.mjs (discover + plan + execute + review lote)
└── lib/recipe.mjs           (compose, gate runner)
```

#### API atômica

Cada atômico exporta `run(vars)`:

```javascript
// atomic/execute.mjs
export async function run(vars) {
  const prompt = await loadInstruction('executor', { task: vars.task, ... })
  const result = await agent({ prompt, schema: EXECUTION_SCHEMA, ... })
  return { ok: true, outputs: { branch: result.branch, commits: result.commits } }
}
```

**Contrato:** `{ ok: boolean, outputs: Record<string, any> }`. `outputs` é o
que o recipe usa pra passar pras próximas steps. Falha = `ok: false` +
`outputs` com contexto do erro (o recipe aborta).

#### API `compose()`

```javascript
// lib/recipe.mjs
export function compose(name, steps) {
  return async (vars) => {
    const history = []
    let state = { ...vars }
    for (const step of steps) {
      const resolvedVars = renderTemplate(step.vars, state) // interpola {{stepName.field}}
      const result = await step.run(resolvedVars)
      history.push({ step: step.name, ...result })
      if (!result.ok) return { ok: false, history, finalState: state }
      Object.assign(state, result.outputs) // outputs viram state pra próxima step
    }
    return { ok: true, history, finalState: state }
  }
}
```

**Comportamento:**
- Executa steps em sequência
- Interpola vars entre steps via `{{stepName.field}}` (usa `renderTemplate`)
- Aborta em `ok: false` — retorna `history` com o que aconteceu até o erro
- `outputs` de cada step mergeiam no state global (próxima step vê tudo)

#### Exemplo: recipe `agent-task`

```javascript
// recipes/agent-task.mjs
import { compose } from '../lib/recipe.mjs'
import { run as runExecute } from '../atomic/execute.mjs'
import { run as runReview } from '../atomic/review.mjs'

export default compose('agent-task', [
  { name: 'execute', run: runExecute, vars: { task: '{{task}}', context: '{{context}}' } },
  { name: 'review',  run: runReview,  vars: { branch: '{{execute.branch}}', commits: '{{execute.commits}}' } },
])
```

O recipe não sabe como executar nem como revisar — só declara a sequência.
Mudar a lógica de review = mudar `atomic/review.mjs`, não o recipe.

#### Vantagem

| Antes (monolítico) | Depois (recipes + atômicos) |
|---|---|
| Mudar review = editar 3 workflows | Mudar review = editar 1 atômico |
| Novo recipe = copiar+colar lógica | Novo recipe = compor atômicos existentes |
| Schema duplicado entre workflows | Schema importado de `lib/schemas.mjs` |
| Prompt inline | Prompt via `loadInstruction()` |

#### Diagrama atualizado (pós-F4-alvo)

```
recipes/*.mjs ──→ atomic/*.mjs ──→ lib/instructions.mjs (prompts)
               (compose)        ──→ lib/schemas.mjs        (schemas)
                                  ──→ lib/personas.mjs     (identidade)

recipes/*.mjs ──→ lib/recipe.mjs (compose, gate runner, interpolação)

workflows/*.mjs ──→ lib/instructions.mjs (loader recursivo)
                  lib/personas.mjs     (resolvePersona)
                  lib/schemas.mjs        (schemas centralizados)
                  lib/cli.mjs            (adapter senescal)
                  lib/packet.mjs         (bloco de auto-carga)
                  lib/parsers.mjs        (parsers puros)
                  lib/template.mjs       (render {{var}}, {{#if}}, {{#each}})

.claude/personas/  (source of truth da identidade)
└── ...
```

### Cleanup final — validação cross-repo (F5 — contrato)

> **Nota:** a F5 (#359) ainda não foi implementada. Esta seção documenta o
> **contrato** da validação final — o que o script de cleanup deve entregar.

A F5 é a fase de **higienização final**: após todas as migrações (F1-F4),
garante que nada ficou órfão, duplicado ou inconsistente. É a última rede de
segurança antes de considerar o milestone completo.

#### Validação cross-repo

O script de validação (a ser criado em `.claude/workflows/scripts/validate-consistency.mjs`
ou similar) detecta:

| Checar | Detecção | Ação |
|---|---|---|
| Schemas órfãos | Schemas declarados inline em workflows (não importados de `lib/`) | Apontar workflow + linha |
| Prompts órfãos | Strings de prompt hardcoded em workflows (não via `loadInstruction`) | Apontar workflow + linha |
| Personas órfãs | Arquivos em `.claude/personas/` sem `name` no frontmatter | Apontar arquivo |
| Personas duplicadas | Duas personas com o mesmo `name` em paths diferentes | Apontar ambos os paths |
| Instructions duplicadas | Duas instructions com o mesmo `name` em subpastas diferentes | Apontar ambos os paths |
| `.claude/agents/` redundante | Agents que duplicam capability já coberta por persona + agent canônico | Apontar agente |
| Templates desalinhados | `templates/claude/personas/*.md` (source, no pacote) vs agents instalados (`.claude/agents/*.md`) em outros repos | Sugerir `senescal setup run claude` (default sobrescreve; `--preserve-existing` pula) |

**Saída:** JSON com lista de violações (`{ type, file, line?, detail }`). Zero
violações = migração completa.

#### Remoção de `.claude/agents/` redundantes

A F3 criou `.claude/personas/` como fonte de **identidade**. `.claude/agents/`
continua sendo fonte de **capabilities** (tools, model defaults). A F5
identifica agents em `.claude/agents/` que se tornaram redundantes — por
exemplo, se uma persona já declara `role: implementor` e o agent
`github-implementor` já provê as tools necessárias, um agent duplicado
`implementor-matheus.md` pode ser removido (a persona `matheus.md` já cobre a
identidade).

**Regra:** só remove após confirmação manual — o script lista candidatos, não
remove automaticamente.

#### Validação de consistência templates vs instalados

O senescal instala agents em outros repos via `senescal setup run claude`.
A F5 adiciona um check que compara o **template** (`.claude/agents/*.md` no
repo fonte) com os agents **instalados** (em repos consumidores). Se o template
mudou e o consumer não rodou `setup run`, aponta drift.

**Conferência real** (não existe `setup check drift`): re-provisionar e
conferir o diretório destino —
```bash
senescal setup run claude   # default sobrescreve; --preserve-existing pula
ls .claude/agents           # personas de templates/claude/personas/ renderizadas
```

#### Diagrama atualizado (pós-F5-alvo)

```
.claude/instructions/              (source of truth dos prompts)
├── classify/  ──→ classifier
├── implement/ ──→ executor, issue-implementor, issue-fixer, pipeline-implementor
├── plan/      ──→ planner, issue-replanner, discover-milestone, generate-milestone, verify-plan
└── review/    ──→ pr-reviewer, pr-reviewer-publish, branch-reviewer, code-reviewer-task

.claude/personas/                  (source of truth da identidade)
├── _base/default.md    (persona canônica)
├── implementor/*.md    (personas concretas)
├── reviewer/*.md
└── planner/*.md

.claude/agents/                    (source of truth das capabilities)
└── *.md              (agent canônico — tools, model, isolation)

.claude/workflows/
├── lib/                (schemas, instructions, cli, parsers, template, personas, recipe)
├── atomic/             (workflows de fase única)
├── recipes/            (orquestradores compostos)
└── scripts/
    └── validate-consistency.mjs   (F5 — validação cross-repo)

workflows/*.mjs         (5 workflows canônicos — consomem lib + recipes)
```

#### Nota final — arquitetura estável

Com F5 completa, a arquitetura do milestone #29 está **estável**:

- ✅ **Zero inline** — todos os schemas, prompts e helpers vivem em `lib/`
- ✅ **Source of truth separadas** — instructions (prompts), personas (identidade),
  agents (capabilities), schemas (validação)
- ✅ **Composição declarativa** — recipes orquestram atômicos, não lógica inline
- ✅ **Validação cross-repo** — script detecta drifts antes de virar bug em produção
- ✅ **Migration guide** — outros repos podem adotar a arquitetura (ver
  [`migration-guide.md`](migration-guide.md))

Mudanças futuras seguem o princípio: **nova capability → agent; nova identidade
→ persona; novo prompt → instruction; novo schema → `lib/schemas.mjs`; nova
orquestração → recipe.** Cada tipo de mudança tem um único lugar.

## Seção 3: Ordem de execução

## Seção 3: Ordem de execução

| Issue | Fase | Título | Depende de | Status |
|---|---|---|---|---|
| #350 | F0-doc | Documentar mapeamento | — | ✅ |
| #351 | F1 | Migrar workflows pra lib | #350 | ✅ |
| #352 | F1-doc | Documentar migração | #351 | ✅ |
| #353 | F2 | Reorganizar instructions em subpastas | #351 | ✅ |
| #354 | F2-doc | Documentar reorganização | #353 | ✅ |
| #355 | F3 | Personas com extends (código) | #353 | ⏳ |
| #356 | F3-doc | Documentar personas (contrato) | #353 | ✅ |
| #357 | F4 | Recipes (workflows compostos) | #355 | ⏳ |
| #358 | F4-doc | Documentar recipes (contrato) | #357 | ✅ |
| #359 | F5 | Cleanup final | #357 | ⏳ |
| #360 | F5-doc | Documentar cleanup + migration guide | #359 | 🔄 |

Cada fase de implementação (ímpar) é seguida da sua fase de documentação (par).
Dependências são sequenciais dentro do trilho doc, e a cadeia principal corre
#350 → #351 → #353 → #355 → #357 → #359.

## Seção 4: Referências

- **Mapeamento completo:** `docs/milestones/workflows-v2-migration-map.md`
- **Milestone:** #29 — workflows-deterministicos-v2
- **Umbrella:** #348

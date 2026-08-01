# Arquitetura — workflows determinísticos v2

> Resumo executivo da arquitetura-alvo do milestone #29. O inventário completo
> (14 instructions, 8 schemas, 5 workflows, 6 agents) e o plano de migração
> detalhado vivem em `docs/milestones/workflows-v2-migration-map.md`.
>
> **Milestone:** #29 — workflows-deterministicos-v2
> **Umbrella:** #348
> **Issue:** #352 (F1-doc)
> **Autor:** Bruno Teixeira (implementor)
> **Data:** 2026-08-01

## Seção 1: Visão geral

**Objetivo do milestone #29:** tornar os workflows do prismanage determinísticos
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
- **F1 concluída** (#351) ✅ — Migração dos workflows pra lib (zero inline)
- **F1-doc** (#352) 🔄 — Documentação da migração (esta issue)
- **F2-F5** — Pendentes, executadas na ordem da Seção 3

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
- `message` em `REVIEW_SCHEMA` promovido a opcional (antes só na cópia do prismanage-task)
- `extendSchema` criado p/ variações (antes cada workflow re-declarava)

### Helpers compartilhados

**`lib/cli.mjs`** — adapter único para invocar o CLI `prismanage`:
```javascript
import { runPrismanage } from './lib/cli.mjs'

// Roda prismanage <args> --json e retorna payload parseado
const result = await runPrismanage(['github', 'sync', 'push'], { dryRun: false })
```
Resolução do entrypoint: `npm root -g` + `@prismanage/cli/bin/prismanage.mjs`.
Spawn via `node` (portável, evita shim `.cmd` do Windows).

**`lib/packet.mjs`** — helper p/ montar bloco de auto-carga de contexto por papel:
```javascript
import { packetBlock } from './lib/packet.mjs'

// Monta bloco markdown p/ subagente carregar contexto via prismanage github check packet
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
  ├──→ lib/cli.mjs              (runPrismanage)
  │    └──→ lib/parsers.mjs     (safeJsonParse)
  ├──→ lib/packet.mjs           (packetBlock)
  └──→ lib/parsers.mjs          (firstResult, readIssueNumber, readBranch, readPrNumber)
```

### Workflows migrados (5/5)

| Workflow | Imports da lib |
|---|---|
| **agent-task.mjs** | `EXECUTION_SCHEMA`, `REVIEW_SCHEMA`, `loadInstruction`, `getInstructionMeta`, `packetBlock` |
| **prismanage-task.mjs** | `IMPL_SCHEMA`, `REVIEW_SCHEMA`, `classifySchema`, `loadInstruction`, `getInstructionMeta`, `runPrismanage`, parsers |
| **implement-milestone-issues.mjs** | `IMPL_SCHEMA`, `REVIEW_SCHEMA`, `DISCOVERY_SCHEMA`, `classifySchema`, `extendSchema`, `loadInstruction`, `runPrismanage`, parsers |
| **plan-milestone.mjs** | `GEN_SCHEMA`, `PLAN_SCHEMA`, `VERIFY_SCHEMA`, `DISCOVERY_SCHEMA`, `loadInstruction` |
| **review-open-prs.mjs** | `REVIEW_SCHEMA`, `loadInstruction`, `packetBlock` |

**Resultado:** zero schemas/prompts/helpers inline. Mudança de contrato vira um
único edit em `lib/schemas.mjs` ou `lib/instructions.mjs`, não 5 edits em 5 workflows.

### Pilares pendentes

- **Personas** (F3, #355): `.claude/personas/` com herança via `extends` (`_base` +
  personas concretas por papel); identidade de agente resolvida em runtime
- **Recipes** (F4, #357): workflows atômicos por ação + recipes compostos que
  orquestram atômicos sem re-declarar lógica
- **Cleanup** (F5, #359): remoção de duplicados residuais e validação cross-repo
  (nada de prompt/schema/persona órfão ou duplicado após a migração)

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

---
feature: "workflows-v2"
type: guide
title: "Workflows determinísticos v2 — Migration Guide"
status: in-progress
owner: "matheusmaiberg"
updated: "2026-08-02"
created: "2026-08-02"
branch: "i360-f5-doc-documentar-cleanup-final"
prefix: "WFV2"
issue: "348"
milestone: "workflows-deterministicos-v2"
depends_on: []
required_by: []
aliases: ["workflows-v2-migration-guide"]
cssclasses: [spec, spec-guide]
tags: [spec, guide, migration]
---

# Migration Guide — Workflows determinísticos v2

> Guia de migração para outros repos que queiram adotar a arquitetura
> determinística do senescal. Pressupõe que você já tem workflows com Agent
> SDK e quer eliminar duplicação de schemas, prompts e helpers.
>
> **Referência completa:** [arquitetura.md](arquitetura.md)

## Pré-requisitos

| Item | Versão mínima | Como verificar |
|---|---|---|
| **senescal CLI** | versão com `docs make spec` e `docs check conventions` | `senescal --version` |
| **Node.js** | 20+ | `node --version` |
| **Agent SDK** | qualquer versão compatível com JSON Schema draft 7 | — |
| **Estrutura base** | `.claude/workflows/` já existente | — |

Se seu repo ainda não tem workflows, este guia não se aplica — comece pelos
[docs do Agent SDK](https://docs.anthropic.com/en/docs/agents-and-tools/claude-code/agent-sdk) primeiro.

---

## Passo 1 — Scaffold da lib

Copie a estrutura de `lib/` pro seu repo. Cada módulo tem responsabilidade
única — você pode copiar só o que precisa.

```bash
mkdir -p .claude/workflows/lib
```

**Módulos disponíveis:**

| Módulo | Responsabilidade | Quando copiar |
|---|---|---|
| `lib/schemas.mjs` | Schemas canônicos + `extendSchema` + factory | Sempre (base de tudo) |
| `lib/instructions.mjs` | Loader recursivo de `.md` com frontmatter | Sempre |
| `lib/template.mjs` | Motor de template (`{{var}}`, `{{#if}}`, `{{#each}}`) | Sempre (dependência de instructions) |
| `lib/cli.mjs` | Adapter pra invocar CLI local (ex.: `senescal --json`) | Se seu workflow invoca CLI |
| `lib/parsers.mjs` | Parsers puros (safeJsonParse, firstResult, etc.) | Se seu workflow parseia JSON |
| `lib/packet.mjs` | Helper de auto-carga de contexto por papel | Se seu workflow usa subagentes |
| `lib/personas.mjs` | Resolução de persona com herança | Se quiser personas (passo 5) |
| `lib/recipe.mjs` | `compose()` pra recipes | Se quiser recipes (F4) |

**Dependências entre módulos:**
```
instructions.mjs ──→ template.mjs
cli.mjs          ──→ parsers.mjs
recipe.mjs       ──→ template.mjs (para interpolação entre steps)
personas.mjs     ──→ instructions.mjs (parseInstruction)
```

**Regra:** cada módulo deve ser **independente** — importar só o que precisa.
Não crie dependências circulares.

---

## Passo 2 — Organizar instructions em subpastas

Crie `.claude/instructions/` com subpastas por **categoria de ação**:

```
.claude/instructions/
├── classify/       (roteamento/classificação)
├── implement/      (execução de código)
├── plan/           (planejamento e descoberta)
└── review/         (revisão de diff/PR)
```

**Formato do `.md`:**
```markdown
---
name: <nome-da-instruction>
version: 1
vars.required: <var1>, <var2>
vars.optional: <var3>, <var4>
agents: <agentType canônico>        # opcional
isolation: <worktree | none>        # opcional
---
<corpo em markdown com placeholders {{var}}, {{#if}}, {{#each}}>
```

**Convenções:**
- `name` = basename do arquivo (sem `.md`)
- `vars.required` ausente → loader throw (caller passou vars errado)
- `vars.optional` ausente → vira string vazia no template
- Dotted keys (`vars.required`) → expandidos pra objetos aninhados
- Placeholders no corpo sem var correspondente → vazio (não é erro)

**Loader:** o `listInstructions()` busca recursivamente — o nome do arquivo
(basename) é a chave. Subpastas são só organização no disco; o contrato de
consumo é sempre `name → prompt`.

---

## Passo 3 — Migrar schemas inline pra `lib/schemas.mjs`

Se seus workflows declaram schemas JSON inline (dentro do `agent({ schema: {...} })`),
mova-os pra `lib/schemas.mjs`.

**Antes (inline):**
```javascript
// workflow.mjs
const result = await agent({
  prompt: '...',
  schema: {
    type: 'object',
    properties: {
      verdict: { type: 'string', enum: ['approve', 'needs_fixes', 'reject'] },
      summary: { type: 'string' },
    },
    required: ['verdict', 'summary'],
  },
})
```

**Depois (lib):**
```javascript
// lib/schemas.mjs
export const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['approve', 'needs_fixes', 'reject'] },
    summary: { type: 'string' },
    message: { type: 'string' },  // opcional
  },
  required: ['verdict', 'summary'],
}

// workflow.mjs
import { REVIEW_SCHEMA } from './lib/schemas.mjs'

const result = await agent({ prompt: '...', schema: REVIEW_SCHEMA })
```

**Variações de schema:** use `extendSchema(base, extra)` em vez de re-declarar:
```javascript
import { extendSchema, IMPL_SCHEMA } from './lib/schemas.mjs'

const IMPL_WITH_ISSUE = extendSchema(IMPL_SCHEMA, { required: ['issue_number'] })
```

**Regra de nomeação:** `<CONTEXTO>_SCHEMA` (ex.: `REVIEW_SCHEMA`, `IMPL_SCHEMA`).
Factory pra schemas dinâmicos: `classifySchema(roles)` (enum construído em runtime).

---

## Passo 4 — Migrar prompts inline pra `loadInstruction()`

Se seus workflows têm strings de prompt hardcoded, mova-as pra `.md` em
`.claude/instructions/<categoria>/`.

**Antes (inline):**
```javascript
const result = await agent({
  prompt: `Você é um implementador. Sua tarefa: ${task}\n\nContexto: ${context}`,
  schema: IMPL_SCHEMA,
})
```

**Depois (instruction):**
```markdown
<!-- .claude/instructions/implement/executor.md -->
---
name: executor
version: 1
vars.required: task
vars.optional: context, packetBlock
agents: github-implementor
isolation: worktree
---
Você é um implementador. Sua tarefa: {{task}}

{{#if context}}
Contexto: {{context}}
{{/if}}

{{#if packetBlock}}
{{packetBlock}}
{{/if}}
```

```javascript
// workflow.mjs
import { loadInstruction } from './lib/instructions.mjs'

const prompt = await loadInstruction('executor', { task, context, packetBlock })
const result = await agent({ prompt, schema: IMPL_SCHEMA })
```

**Validação:** `vars.required` ausente no `loadInstruction()` → throw. Se você
esquecer de passar `task`, o erro é imediato (não em runtime no meio do workflow).

---

## Passo 5 — Criar personas (opcional)

Se você quer separar **identidade** (nome, tom, preâmbulo) de **capabilities**
(tools, model defaults), crie `.claude/personas/`.

**Estrutura:**
```
.claude/personas/
├── _base/
│   └── default.md       # persona canônica (todos herdam)
├── implementor/
│   └── <nome>.md        # persona concreta
└── reviewer/
    └── <nome>.md
```

**Formato do `.md`:**
```markdown
---
name: <nome>
version: 1
extends: _base/default     # opcional; default é _base/default
role: implementor          # implementor | reviewer | planner
tone: direto               # estilo de comunicação
preamble: |
  <texto que vai no início do prompt>
---
```

**Herança:** concreta sobrepõe campos da base (merge raso). Arrays **não** são
mergeados — a concreta substitui inteiramente.

**Resolução em runtime:**
```javascript
import { resolvePersona } from './lib/personas.mjs'

const persona = await resolvePersona('matheus')
// persona = { name: 'matheus', role: 'implementor', tone: 'direto', preamble: '...' }
```

**Integração com instructions:** instructions podem ter `{{#if personaPreamble}}`
no template. O workflow resolve a persona e passa `personaPreamble: persona.preamble`
pro `loadInstruction()`.

**Quando NÃO usar personas:** se seus agents já têm identidade hardcoded (tom,
nome) e você não precisa trocar — não migre por migrar. Personas fazem sentido
quando você quer reutilizar a mesma capability (agent) com identidades diferentes.

---

## Passo 6 — Validar

Após a migração, rode as validações pra garantir que nada ficou pra trás.

**1. Validação de convenções:**
```bash
senescal docs check conventions
```
Verifica que o núcleo da spec está completo (prd, ears, tasks, status, decisions,
context, tests) e que os frontmatters estão válidos.

**2. Testes da lib:**
```bash
cd .claude/workflows && node --test __tests__/
```
Se você copiou a lib, escreva testes pra ela — pelo menos snapshot tests pras
instructions e pros schemas.

**3. Conferência dos agents provisionados (pós-F5):** não existe
`setup check drift`. A conferência real é re-provisionar e inspecionar o
resultado:
```bash
senescal setup run claude   # default sobrescreve; --preserve-existing pula
ls .claude/agents           # personas de templates/claude/personas/ renderizadas
```
Confere que as personas do pacote (`templates/claude/personas/`) renderizaram
em `.claude/agents/` do repo consumidor.

**4. Checklist manual:**
- [ ] Zero schemas inline nos workflows (todos importados de `lib/schemas.mjs`)
- [ ] Zero prompts inline nos workflows (todos via `loadInstruction()`)
- [ ] Subpastas de instructions categorizadas (classify/, implement/, plan/, review/)
- [ ] Frontmatter completo (name, version, vars.required, vars.optional)
- [ ] `vars.required` ausente → throw (testado)
- [ ] Personas (se usadas): `_base/default.md` existe, concretas têm `extends`

**5. Validação pós-migração — zero órfãos (F5):**

Em cada repo consumidor, rode o provisionamento (instala os agents a partir
das personas do pacote senescal) e confirme zero órfãos:

```bash
senescal setup run claude
ls .claude/agents/*.md
```

O conjunto de `.claude/agents/*.md` instalados deve ser **exatamente** o
conjunto das personas concretas (`.md` de topo em
`templates/claude/personas/*.md` do pacote senescal, sem `_base/`) — nenhum
agent sem persona e nenhuma persona sem agent instalado. O antigo template
congelado em `agents/` não existe mais pós-F5; se ele ainda aparecer no seu
ambiente, você está numa versão pré-F5 do senescal — atualize o pacote.
No próprio repo do senescal, essa invariante está travada em teste
permanente (`packages/cli/test/workflows-f5-cleanup.test.mjs`, issue #359).

---

## Troubleshooting

### `vars.required ausente: task`

**Causa:** `loadInstruction(name, vars)` foi chamado sem uma das vars marcadas
como obrigatória no frontmatter (`vars.required: task, context`).

**Fix:** confira o frontmatter do `.md` — a var existe em `vars.required`? Se
deveria ser opcional, mova pra `vars.optional`. Se é obrigatória, garanta que o
caller passa.

### `Instruction not found: foo`

**Causa:** `loadInstruction('foo', ...)` mas não existe arquivo com `name: foo`
(no frontmatter) em `.claude/instructions/` ou subpastas.

**Fix:**
1. O arquivo existe? `find .claude/instructions -name 'foo.md'`
2. O frontmatter tem `name: foo`? (sem typos)
3. O loader cacheia — se você acabou de criar o arquivo, pode precisar
   reiniciar o processo (o cache é em memória, por sessão).

### `Persona not found: bar`

**Causa:** `resolvePersona('bar')` mas não existe `.claude/personas/**/bar.md`.

**Fix:**
1. O arquivo existe? `find .claude/personas -name 'bar.md'`
2. O frontmatter tem `name: bar`?
3. Se a persona tem `extends: _base/custom`, o arquivo `_base/custom.md` existe?

### `Schema inválido: property 'x' is not defined`

**Causa:** O agent retornou JSON com propriedades fora do schema. O Agent SDK
é estrito — propriedades não declaradas no schema são rejeitadas.

**Fix:**
1. Revise o schema em `lib/schemas.mjs` — a propriedade `x` deveria estar em
   `properties`?
2. Se é uma variação, use `extendSchema(base, { properties: { x: ... } })`.

### `Conflito de tipo: base tem string, concreta tem array`

**Causa:** A persona base define `tone: "profissional"` (string), e a concreta
tenta sobrescrever com `tone: [direto, critico]` (array). Herança é rasa mas
exige compatibilidade de tipo.

**Fix:** escolha um tipo e siga. Se `tone` deve ser string na base, concreta
também deve ser string. Se precisa de array, declare array na base.

### Migration falhou: agents antigos ainda inline

**Causa:** Esqueceu de migrar um workflow — ele ainda tem schema/prompt inline.

**Fix:**
```bash
# Detecta schemas inline
grep -rn "schema: {" .claude/workflows/*.mjs

# Detecta prompts inline (string grande)
grep -rn "prompt: \`" .claude/workflows/*.mjs
```
Mova o que sobrou pra `lib/` e `.claude/instructions/`.

---

## Resumo da arquitetura-alvo

```
.claude/
├── instructions/                  (source of truth dos prompts)
│   ├── classify/*.md
│   ├── implement/*.md
│   ├── plan/*.md
│   └── review/*.md
├── personas/                      (source of truth da identidade; opcional)
│   ├── _base/default.md
│   └── <papel>/<nome>.md
├── agents/                        (source of truth das capabilities)
│   └── *.md
└── workflows/
    ├── lib/                       (infraestrutura compartilhada)
    │   ├── schemas.mjs
    │   ├── instructions.mjs
    │   ├── template.mjs
    │   ├── cli.mjs
    │   ├── parsers.mjs
    │   ├── packet.mjs
    │   ├── personas.mjs
    │   └── recipe.mjs
    ├── atomic/                    (workflows de fase única; pós-F4)
    ├── recipes/                   (orquestradores compostos; pós-F4)
    └── *.mjs                      (5 workflows canônicos)
```

**Princípio:** cada tipo de mudança tem um único lugar.
- Mudar prompt → `.claude/instructions/<categoria>/<nome>.md`
- Mudar schema → `lib/schemas.mjs`
- Mudar identidade → `.claude/personas/<papel>/<nome>.md`
- Mudar capability → `.claude/agents/<nome>.md`
- Mudar orquestração → `recipes/<nome>.mjs`
- Mudar fase → `atomic/<nome>.mjs`

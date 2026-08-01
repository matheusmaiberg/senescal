> **Playbook de implementação**

## Objetivo

Migrar os 5 workflows para usar a lib existente (`.claude/workflows/lib/`): schemas centralizados, instructions com frontmatter, helpers compartilhados. Eliminar duplicação de prompts e schemas inline.

## Estado atual (parseado do mapeamento F0)

### Schemas duplicados

- `REVIEW_SCHEMA`: 4 cópias inline (prismanage-task L47-70, agent-task L30-51, implement-milestone L?, review-open-prs L?)
- `IMPL_SCHEMA`: 2 cópias inline (prismanage-task L29-46, implement-milestone L?)
- `CLASSIFY_SCHEMA`: 2 cópias inline (prismanage-task L205-209, implement-milestone L227-231)
- Canônico em `.claude/workflows/lib/schemas.mjs`

### Instructions órfãs

14 arquivos em `.claude/instructions/` — nenhum workflow os usa. Prompts hardcoded inline:
- `prismanage-task.mjs` L247-278: cópia de `issue-implementor.md`
- `agent-task.mjs` L82-100: cópia de `executor.md`
- `implement-milestone-issues.mjs`: múltiplos prompts inline

### Helpers duplicados

- `runPrismanage`: 2 cópias (prismanage-task L122-134, implement-milestone L47-56)
- `packetBlock`: 3 cópias (agent-task L65-76 + L137-139, review-open-prs L73-77)

## Especificação

### 1. Schemas: importar do canônico

**Todos os workflows** devem importar schemas de `.claude/workflows/lib/schemas.mjs`:

```javascript
import { REVIEW_SCHEMA, IMPL_SCHEMA, EXECUTION_SCHEMA } from './lib/schemas.mjs'
```

**Drifts a resolver antes:**
- `REVIEW_SCHEMA` do prismanage-task tem campo `message` (L68) ausente no canônico → **promover `message` a opcional no canônico** (adicionar `message: { type: 'string' }` em schemas.mjs L33)
- `IMPL_SCHEMA` do implement-milestone tem `issue_number` required (L86) → usar `extendSchema(IMPL_SCHEMA, { required: ['issue_number'] })` (helper documentado em schemas.mjs L8-11)

**CLASSIFY_SCHEMA:** criar factory `classifySchema(roles)` em schemas.mjs:

```javascript
export function classifySchema(roles) {
  return {
    type: 'object',
    required: ['role'],
    properties: { role: { type: 'string', enum: roles.map(r => r.role) } },
  }
}
```

Apagar as 2 cópias inline.

### 2. Instructions: usar loadInstruction

**Todos os prompts hardcoded** devem ser substituídos por `loadInstruction('<nome>', vars)`:

```javascript
import { loadInstruction } from './lib/instructions.mjs'

const prompt = loadInstruction('issue-implementor', {
  task, context, issueNumber, branch, personaPreamble
})
```

**Mapeamento (do doc F0):**

| Workflow | Prompt inline | Instruction |
|---|---|---|
| prismanage-task · Implement | L247-278 | issue-implementor.md |
| prismanage-task · Review | L339-356 | pr-reviewer.md |
| agent-task · Execute | L82-100 | executor.md |
| implement-milestone · Implement | L? | pipeline-implementor.md |
| implement-milestone · Fix | L? | issue-fixer.md |
| implement-milestone · Review | L331-343 | branch-reviewer.md |
| review-open-prs · Review | L? | pr-reviewer.md |

### 3. Helpers: criar lib/cli.mjs e lib/packet.mjs

**`lib/cli.mjs`:** adapter único para `runPrismanage`:

```javascript
export async function runPrismanage(args, { dryRun = false } = {}) {
  // implementação unificada (prismanage-task L122-134 + implement-milestone L47-56)
}
```

**`lib/packet.mjs`:** helper único para `packetBlock`:

```javascript
export function packetBlock(issueRef, role) {
  // implementação unificada (agent-task L65-76)
}
```

### 4. Frontmatter: agentType e isolation

**Instructions** devem declarar `agents` e `isolation` no frontmatter. Workflows leem via `getInstructionMeta('<nome>')`:

```javascript
const meta = getInstructionMeta('executor')
// meta.agents = 'github-implementor'
// meta.isolation = 'worktree'
```

## Arquivos

**Criar:**
- `.claude/workflows/lib/cli.mjs` (adapter runPrismanage)
- `.claude/workflows/lib/packet.mjs` (helper packetBlock)

**Alterar:**
- `.claude/workflows/lib/schemas.mjs` (adicionar `message` em REVIEW_SCHEMA, factory `classifySchema`)
- `.claude/workflows/prismanage-task.mjs` (importar schemas + loadInstruction + runPrismanage)
- `.claude/workflows/agent-task.mjs` (importar schemas + loadInstruction + packetBlock)
- `.claude/workflows/implement-milestone-issues.mjs` (importar schemas + loadInstruction + runPrismanage + extendSchema)
- `.claude/workflows/review-open-prs.mjs` (importar schemas + loadInstruction + packetBlock)
- `.claude/workflows/plan-milestone.mjs` (importar schemas + loadInstruction)

**NÃO tocar:**
- `.claude/instructions/*.md` (reorganização é F2)
- `.claude/agents/*.md`
- `packages/cli/`

## Critérios de aceite

```gates
# 1. Schemas importados (zero declarações inline)
! grep -q "const REVIEW_SCHEMA = {" .claude/workflows/prismanage-task.mjs
! grep -q "const IMPL_SCHEMA = {" .claude/workflows/prismanage-task.mjs
! grep -q "const EXECUTION_SCHEMA = {" .claude/workflows/agent-task.mjs

# 2. Instructions carregadas via loadInstruction
grep -q "loadInstruction('issue-implementor'" .claude/workflows/prismanage-task.mjs
grep -q "loadInstruction('executor'" .claude/workflows/agent-task.mjs

# 3. Helpers criados
test -f .claude/workflows/lib/cli.mjs
test -f .claude/workflows/lib/packet.mjs

# 4. Factory classifySchema existe
grep -q "export function classifySchema" .claude/workflows/lib/schemas.mjs

# 5. Drift do REVIEW_SCHEMA resolvido
grep -q "message: { type: 'string' }" .claude/workflows/lib/schemas.mjs

# 6. extendSchema usado no implement-milestone
grep -q "extendSchema(IMPL_SCHEMA" .claude/workflows/implement-milestone-issues.mjs

# 7. Testes passando
cd packages/cli && node --test
```

## Perguntas bloqueantes

1. **Drift do `message` em REVIEW_SCHEMA:** promover a opcional no canônico ou criar `REVIEW_SCHEMA_WITH_MESSAGE`?
   - **Default:** promover a opcional (mais simples, backward compatible)
   - **Se ambíguo:** PARE e comente na issue

2. **`runPrismanage` com dryRun:** adapter deve aceitar `{ dryRun }` como opção ou sempre passar `--json`?
   - **Default:** `{ dryRun = false }` como opção (flexível)
   - **Se ambíguo:** PARE e comente na issue

## Dependências

- **Depende de:** #349 (F0), #350 (F0-doc)
- **Bloqueia:** #352 (F1-doc), #353 (F2)

## Milestone

#29 — workflows-deterministicos-v2

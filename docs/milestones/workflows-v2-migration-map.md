# F0 — Mapeamento de migração: workflows → instructions/personas/schemas

> Documento de inventário e plano de migração da arquitetura de automação do
> prismanage. Entrada da F1 (migração efetiva). Sem ele, a F1 trabalha no escuro.
>
> **Milestone:** #29 — workflows-deterministicos-v2
> **Issue:** #349
> **Autor:** Bruno Teixeira (implementor)
> **Data:** 2026-08-01

## Resumo executivo

A infraestrutura de **instructions como fonte única de prompts** e **schemas
centralizados** já está implementada em `.claude/workflows/lib/` (loader com
frontmatter, template engine Handlebars-like, parsers puros, schemas canônicos),
mas **nenhum dos 5 workflows a consome**. Cada workflow re-declara schemas e
prompts inline — duplicando conteúdo, violando DRY e dificultando evolução.

O estado atual é de **infrastrutura pronta, migração pendente**. Este documento
cataloga o que existe, mapeia duplicações e propõe a ordem de migração.

---

## Seção 1: Inventário de instructions

14 arquivos em `.claude/instructions/`. Nenhum é importado por um workflow —
são **prompts órfãos**, mas cujo conteúdo já foi replicado (literal ou adaptado)
dentro dos workflows como strings inline. A infra de loader (`lib/instructions.mjs`)
os lê, parseia frontmatter e renderiza placeholders — é só trocar a string inline
por `loadInstruction('<nome>', vars)`.

| Instruction | Frontmatter chave | Espelha prompt hardcoded de | Ação |
|---|---|---|---|
| branch-reviewer.md | vars.required: branch, issueNumber | órfão | manter |
| classifier.md | vars.required: rolesList, issueTitle | prismanage-task.mjs L210-214 | migrar |
| code-reviewer-task.md | vars.required: task, summary, branch | agent-task.mjs L142-177 | migrar |
| discover-milestone.md | vars.required: repo | implement-milestone-issues.mjs ~L140-170 | migrar |
| executor.md | vars.required: task; isolation: worktree | agent-task.mjs L84-112 | migrar (prioridade alta) |
| generate-milestone.md | vars.required: feature, fase | plan-milestone.mjs L74-79 | migrar |
| issue-fixer.md | vars.required: issueNumber, branch, bugsJson | implement-milestone-issues.mjs (fix cycle) | migrar |
| issue-implementor.md | vars.required: task, issueNumber, branch | prismanage-task.mjs L247-278 | migrar (prioridade alta) |
| issue-replanner.md | vars.required: feature, fase, problems | plan-milestone.mjs L166-182 | migrar |
| pipeline-implementor.md | vars.required: issueNumber, issueTitle | implement-milestone-issues.mjs (Phase 4) | migrar |
| planner.md | vars.required: feature, fase, milestoneNumber | plan-milestone.mjs L92-146 | migrar |
| pr-reviewer.md | vars.required: prNumber, diffCmd | review-open-prs.mjs L80-104 | migrar |
| pr-reviewer-publish.md | vars.required: prNumber, branch | prismanage-task.mjs L339-355 | migrar (prioridade alta) |
| verify-plan.md | vars.required: milestoneNumber, issuesList | plan-milestone.mjs L147-165 | migrar |

### branch-reviewer.md

- **Path:** `.claude/instructions/branch-reviewer.md`
- **Tamanho:** 474B / 18L
- **Frontmatter:**
  - `name: branch-reviewer`
  - `version: 1`
  - `vars.required: branch, issueNumber, workdir, repo`
  - `vars.optional: packetBlock`
  - `agents: pr-reviewer`
- **Consumido por:** órfão (nenhum workflow importa)
- **Conteúdo:** revisão de diff de branch contra issue-playbook (sem PR ainda).
  Versão "antes do PR" do `pr-reviewer.md`.
- **Ação:** **manter** — cobre caso legítimo (revisão pré-PR, ex.: gates
  pré-push). Diferencia do `pr-reviewer.md` pela ausência de `prNumber`/`diffCmd`.
- **Justificativa:** o `review-open-prs.mjs` usa `gh pr diff` e sempre tem
  `prNumber`; este instruction é para fluxos alternativos onde o revisor é
  acionado antes do PR existir. Não duplica nenhum workflow hoje.

### classifier.md

- **Path:** `.claude/instructions/classifier.md`
- **Tamanho:** 525B / 15L
- **Frontmatter:**
  - `name: classifier`
  - `version: 2`
  - `vars.required: rolesList, issueTitle`
  - `vars.optional: context, issueNumber, repo`
- **Consumido por:** órfão. Conteúdo replicado em `prismanage-task.mjs` linhas
  211-214 (classificação multi-papel inline).
- **Ação:** **migrar** — substituir a string inline no workflow por
  `loadInstruction('classifier', { rolesList, issueTitle, context, ... })`.
- **Justificativa:** o instruction tem var `issueNumber`/`repo` opcionais que
  habilitam busca dinâmica do body da issue via `gh issue view` — capacidade
  que o inline atual não oferece. Migrar destrava feature já desenhada.

### code-reviewer-task.md

- **Path:** `.claude/instructions/code-reviewer-task.md`
- **Tamanho:** 1360B / 44L
- **Frontmatter:**
  - `name: code-reviewer-task`
  - `version: 1`
  - `vars.required: task, summary, branch, filesChanged, commits`
  - `vars.optional: warnings, packetBlock`
- **Consumido por:** órfão. Conteúdo replicado em `agent-task.mjs` linhas
  142-177 (Bug Hunter phase).
- **Ação:** **migrar** — substituir o prompt inline do Bug Hunter por
  `loadInstruction('code-reviewer-task', { task, summary, branch, ... })`.
- **Justificativa:** o instruction tem `packetBlock` opcional, que habilita
  auto-carga de contexto por papel quando há issue vinculada — o inline atual
  tem a lógica implementada manualmente (ver `agent-task.mjs` 137-139); com a
  migração, o workflow perde ~20 linhas de interpolação manual.

### discover-milestone.md

- **Path:** `.claude/instructions/discover-milestone.md`
- **Tamanho:** 1060B / 23L
- **Frontmatter:**
  - `name: discover-milestone`
  - `version: 1`
  - `vars.required: repo`
  - `vars.optional: milestoneNumber`
- **Consumido por:** órfão. Prompt de descoberta replicado parcialmente em
  `implement-milestone-issues.mjs` linhas 140-170 (Phase 1: Discover).
- **Ação:** **migrar** — o workflow usa lógica custom com `gh issue list` +
  `check queue`; substituir o bloco de prompt do agent() por
  `loadInstruction('discover-milestone', { repo, milestoneNumber })` e alinhar
  o `DISCOVERY_SCHEMA`.
- **Justificativa:** unificar a estratégia de descoberta (hoje o workflow faz
  passos manuais que o instruction já descreve).

### executor.md

- **Path:** `.claude/instructions/executor.md`
- **Tamanho:** 1507B / 42L
- **Frontmatter:**
  - `name: executor`
  - `version: 1`
  - `vars.required: task`
  - `vars.optional: context, issue, packetBlock`
  - `agents: github-implementor`
  - `isolation: worktree`
- **Consumido por:** órfão. Prompt replicado **literalmente** em `agent-task.mjs`
  linhas 84-112 (Phase 1: Execute).
- **Ação:** **migrar (prioridade alta)** — substituir a string de ~30 linhas
  por `loadInstruction('executor', { task, context, issue, packetBlock })`.
  O frontmatter já declara `isolation: worktree`, que o workflow pode consultar
  via `getInstructionMeta('executor')` em vez de hardcodar.
- **Justificativa:** a instruction tem `packetBlock` opcional com auto-carga de
  contexto por papel — o inline do `agent-task.mjs` reimplementa essa lógica
  manualmente (linhas 65-76, 113-116). Migrar reduz 50+ linhas de workflow para
  ~5.

### generate-milestone.md

- **Path:** `.claude/instructions/generate-milestone.md`
- **Tamanho:** 487B / 12L
- **Frontmatter:**
  - `name: generate-milestone`
  - `version: 1`
  - `vars.required: feature, fase`
- **Consumido por:** órfão. Prompt replicado em `plan-milestone.mjs` linhas
  74-79 (Phase 1: Generate).
- **Ação:** **migrar** — substituir o prompt inline por
  `loadInstruction('generate-milestone', { feature, fase })`.
- **Justificativa:** 12 linhas vs. string inline de 6 linhas; ganho é a
  consistência (toda lógica de prompt vive em `.md`, não em `.mjs`).

### issue-fixer.md

- **Path:** `.claude/instructions/issue-fixer.md`
- **Tamanho:** 787B / 23L
- **Frontmatter:**
  - `name: issue-fixer`
  - `version: 2`
  - `vars.required: issueNumber, branch, repo, bugsJson`
  - `vars.optional: personaNote, workdir`
  - `agents: github-implementor`
- **Consumido por:** órfão. Não há workflow que implemente o ciclo de fix —
  o `implement-milestone-issues.mjs` tem o ciclo de fix (MAX_FIX_CYCLES=2)
  embutido, mas com prompt inline próprio.
- **Ação:** **migrar** — o ciclo de fix do `implement-milestone-issues.mjs`
  (Phase 5) deveria usar `loadInstruction('issue-fixer', { issueNumber, branch,
  repo, bugsJson, personaNote })` em vez de compor o prompt manualmente.
- **Justificativa:** o instruction tem `personaNote` (persona do implementor)
  e `workdir` (worktree isolada do milestone) — contexto que o inline atual
  não passa. Migrar alinha o ciclo de fix ao modelo de persona.

### issue-implementor.md

- **Path:** `.claude/instructions/issue-implementor.md`
- **Tamanho:** 1860B / 40L
- **Frontmatter:**
  - `name: issue-implementor`
  - `version: 1`
  - `vars.required: task, issueNumber, branch`
  - `vars.optional: context, personaPreamble`
  - `agents: github-implementor`
- **Consumido por:** órfão. Prompt replicado **literalmente** em
  `prismanage-task.mjs` linhas 247-278 (Phase 2: Implement).
- **Ação:** **migrar (prioridade alta)** — substituir a string de ~30 linhas
  por `loadInstruction('issue-implementor', { task, issueNumber, branch,
  context, personaPreamble })`.
- **Justificativa:** o inline atual é cópia literal — não há razão técnica para
  manter duplicado. A instrução tem `personaPreamble` opcional, que já é montado
  no workflow (linhas 230-240) mas injetado manualmente no prompt. Com
  `loadInstruction`, a injeção é nativa.

### issue-replanner.md

- **Path:** `.claude/instructions/issue-replanner.md`
- **Tamanho:** 1050B / 22L
- **Frontmatter:**
  - `name: issue-replanner`
  - `version: 1`
  - `vars.required: feature, fase, milestoneNumber, problems, umbrellaIssue, issuesList`
  - `agents: spec-planner`
- **Consumido por:** órfão. Prompt replicado em `plan-milestone.mjs` linhas
  166-182 (escalonamento do spec-planner quando a Verify reprova).
- **Ação:** **migrar** — substituir a string inline do fix-prompt por
  `loadInstruction('issue-replanner', { feature, fase, milestoneNumber,
  problems, umbrellaIssue, issuesList })`.
- **Justificativa:** o instruction é mais rico que o inline (lista variáveis
  explicitamente, dá instruções de `sync update-desc` para corrigir em vez de
  recriar). Migrar destrava a correção elegante que o inline atual não tem.

### pipeline-implementor.md

- **Path:** `.claude/instructions/pipeline-implementor.md`
- **Tamanho:** 1731B / 39L
- **Frontmatter:**
  - `name: pipeline-implementor`
  - `version: 1`
  - `vars.required: issueNumber, issueTitle, workdir, repo`
  - `vars.optional: personaNote, milestoneTitle`
  - `agents: github-implementor`
- **Consumido por:** órfão. Caso específico do pipeline de milestone isolado —
  `implement-milestone-issues.mjs` Phase 4 (Implement) usa prompt inline próprio.
- **Ação:** **migrar** — substituir o prompt inline da Phase 4 por
  `loadInstruction('pipeline-implementor', { issueNumber, issueTitle, workdir,
  repo, personaNote, milestoneTitle })`.
- **Justificativa:** o instruction já inclui `VERIFICAÇÃO OBRIGATÓRIA` com
  `prismanage github check gates <N>` — gate que o inline atual não chama antes
  de commitar. Migrar introduz o gate de forma consistente.

### planner.md

- **Path:** `.claude/instructions/planner.md`
- **Tamanho:** 2232B / 39L
- **Frontmatter:**
  - `name: planner`
  - `version: 1`
  - `vars.required: feature, fase, milestoneNumber, milestoneTitle`
  - `agents: spec-planner`
- **Consumido por:** órfão. Prompt replicado em `plan-milestone.mjs` linhas
  92-146 (Phase 2: Plan, createPrompt).
- **Ação:** **migrar** — substituir o `createPrompt` inline por
  `loadInstruction('planner', { feature, fase, milestoneNumber, milestoneTitle })`.
- **Justificativa:** o `createPrompt` inline tem ~50 linhas; o instruction é a
  fonte canônica com o formato de issue-playbook e o roteiro de 6 passos.
  Manter dois lugares onde o formato é descrito é risco de drift.

### pr-reviewer.md

- **Path:** `.claude/instructions/pr-reviewer.md`
- **Tamanho:** 1098B / 35L
- **Frontmatter:**
  - `name: pr-reviewer`
  - `version: 1`
  - `vars.required: prNumber, prTitle, branch, repo, diffCmd`
  - `vars.optional: packetBlock, issueNumber`
  - `agents: pr-reviewer`
- **Consumido por:** órfão. Prompt replicado em `review-open-prs.mjs` linhas
  80-104 (Phase 2: Review).
- **Ação:** **migrar** — substituir o prompt inline por `loadInstruction('pr-reviewer',
  { prNumber, prTitle, branch, repo, diffCmd: 'gh pr diff ...', packetBlock,
  issueNumber })`.
- **Justificativa:** o instruction tem `diffCmd` configurável (o inline fixa
  `gh pr diff`); `packetBlock` opcional já é montado manualmente no workflow.
  Unificar reduz a superfície de mudança quando o protocolo de review evolui.

### pr-reviewer-publish.md

- **Path:** `.claude/instructions/pr-reviewer-publish.md`
- **Tamanho:** 947B / 26L
- **Frontmatter:**
  - `name: pr-reviewer-publish`
  - `version: 1`
  - `vars.required: prNumber, branch, issueNumber`
  - `vars.optional: packetBlock`
  - `agents: pr-reviewer`
- **Consumido por:** órfão. Prompt replicado em `prismanage-task.mjs` linhas
  339-355 (Phase 5: Review).
- **Ação:** **migrar (prioridade alta)** — substituir a string inline por
  `loadInstruction('pr-reviewer-publish', { prNumber, branch, issueNumber,
  packetBlock })`.
- **Justificativa:** cópia literal do instruction no workflow. A diferença é
  que o instruction enfatiza o ciclo completo do papel (publicar review como
  comentário + atualizar estado), que o inline já tenta reproduzir. Unificar
  garante que mudanças no protocolo de publicação se propaguem.

### verify-plan.md

- **Path:** `.claude/instructions/verify-plan.md`
- **Tamanho:** 512B / 13L
- **Frontmatter:**
  - `name: verify-plan`
  - `version: 1`
  - `vars.required: milestoneNumber, issuesList`
- **Consumido por:** órfão. Prompt de verificação replicado parcialmente em
  `plan-milestone.mjs` linhas 147-165 (Phase 3: Verify).
- **Ação:** **migrar** — substituir o prompt inline do Verify por
  `loadInstruction('verify-plan', { milestoneNumber, issuesList })`.
- **Justificativa:** 13 linhas vs. inline equivalente. Consistência: toda
  lógica de prompt em `.md`, toda lógica de orquestração em `.mjs`.

---

## Seção 2: Inventário de schemas

A fonte canônica é `.claude/workflows/lib/schemas.mjs` (120L, 7 schemas
exportados). A infraestrutura de loader existe e os schemas são testados em
`.claude/workflows/__tests__/schemas.test.mjs`. Porém, **nenhum workflow
importa esses schemas** — cada um re-declara sua cópia inline.

| Schema | Canônico | Cópias | Drift | Unificação |
|---|---|---|---|---|
| REVIEW_SCHEMA | lib/schemas.mjs L13-34 | 4x (agent-task, prismanage-task, review-open-prs, implement-milestone) | sem comentário | import canônico |
| EXECUTION_SCHEMA | lib/schemas.mjs L37-48 | 1x (agent-task) | risco de drift | import canônico |
| IMPL_SCHEMA | lib/schemas.mjs L54-66 | 2x (prismanage-task, implement-milestone) | comentário canônico ausente nas cópias | import canônico |
| GEN_SCHEMA | lib/schemas.mjs L69-76 | 1x (plan-milestone) | 1:1 | import canônico |
| PLAN_SCHEMA | lib/schemas.mjs L79-87 | 1x (plan-milestone) | 1:1 | import canônico |
| VERIFY_SCHEMA | lib/schemas.mjs L90-99 | 1x (plan-milestone) | 1:1 | import canônico |
| DISCOVERY_SCHEMA | lib/schemas.mjs L102-120 | 1x (implement-milestone) | comentário `body` só na cópia | import + mover comentário |
| CLASSIFY_SCHEMA | — (dinâmico) | 2x (prismanage-task L205-209, implement-milestone L227-231) | enum do roster | documentar em schemas.mjs |

### REVIEW_SCHEMA

- **Linhas canônicas:** `lib/schemas.mjs` 13-34
- **Campos required:** `verdict` (enum: approve/needs_fixes/reject), `bugs`
  (array de {file, line, description, severity, fix}), `summary`
- **Usado por (inline, duplicado):**
  - `agent-task.mjs` linhas 31-52
  - `prismanage-task.mjs` linhas 48-70
  - `review-open-prs.mjs` linhas 14-35
  - `implement-milestone-issues.mjs` linhas 98-118
- **Ação:** **consolidar** — os 4 workflows devem importar
  `import { REVIEW_SCHEMA } from './lib/schemas.mjs'`.
- **Justificativa:** DRY violado 4 vezes. Qualquer mudança no contrato de
  review (ex.: adicionar campo `confidence`) exige editar 4 arquivos.

### EXECUTION_SCHEMA

- **Linhas canônicas:** `lib/schemas.mjs` 37-48
- **Campos required:** `branch`, `commits`, `summary`, `files_changed`,
  `checks_passed`
- **Usado por (inline, duplicado):**
  - `agent-task.mjs` linhas 18-29
- **Ação:** **consolidar** — `agent-task.mjs` deve importar
  `import { EXECUTION_SCHEMA } from './lib/schemas.mjs'`.
- **Justificativa:** duplicação 1:1. Risco de drift: se o schema canônico
  ganhar um campo optional, a cópia não sabe.

### IMPL_SCHEMA

- **Linhas canônicas:** `lib/schemas.mjs` 54-66
- **Campos required:** `ok`, `branch`, `commits`, `files_changed`
  (`issue_number` é optional — usado pelo `implement-milestone-issues` para
  cross-talk check)
- **Usado por (inline, duplicado):**
  - `prismanage-task.mjs` linhas 30-46
  - `implement-milestone-issues.mjs` linhas 84-97
- **Ação:** **consolidar** — ambos workflows devem importar
  `import { IMPL_SCHEMA } from './lib/schemas.mjs'`.
- **Justificativa:** o comentário canônico explica a nuance de `issue_number`
  ser optional; as cópias inline não têm esse comentário, o que fragiliza
  entendimento.

### GEN_SCHEMA

- **Linhas canônicas:** `lib/schemas.mjs` 69-76
- **Campos required:** `milestone_number`, `title`
- **Usado por (inline, duplicado):**
  - `plan-milestone.mjs` linhas 38-45
- **Ação:** **consolidar** — `plan-milestone.mjs` deve importar
  `import { GEN_SCHEMA } from './lib/schemas.mjs'`.
- **Justificativa:** duplicação 1:1.

### PLAN_SCHEMA

- **Linhas canônicas:** `lib/schemas.mjs` 79-87
- **Campos required:** `umbrella_issue`, `issues`
- **Usado por (inline, duplicado):**
  - `plan-milestone.mjs` linhas 47-55
- **Ação:** **consolidar** — `plan-milestone.mjs` deve importar
  `import { PLAN_SCHEMA } from './lib/schemas.mjs'`.
- **Justificativa:** duplicação 1:1.

### VERIFY_SCHEMA

- **Linhas canônicas:** `lib/schemas.mjs` 90-99
- **Campos required:** `ears_ok`, `playbook_ok`, `queue_ready`
- **Usado por (inline, duplicado):**
  - `plan-milestone.mjs` linhas 57-66
- **Ação:** **consolidar** — `plan-milestone.mjs` deve importar
  `import { VERIFY_SCHEMA } from './lib/schemas.mjs'`.
- **Justificativa:** duplicação 1:1.

### DISCOVERY_SCHEMA

- **Linhas canônicas:** `lib/schemas.mjs` 102-120
- **Campos required:** `milestone_number`, `milestone_title`, `issues`
  (array de {number, title})
- **Usado por (inline, duplicado):**
  - `implement-milestone-issues.mjs` linhas 58-82
- **Ação:** **consolidar** — `implement-milestone-issues.mjs` deve importar
  `import { DISCOVERY_SCHEMA } from './lib/schemas.mjs'`.
- **Justificativa:** a cópia inline tem um comentário extra sobre `body` não
  ser schematizado — esse comentário deve migrar para o schema canônico.

### CLASSIFY_SCHEMA (só inline — não tem versão canônica)

- **Linhas inline:** `prismanage-task.mjs` 205-209
- **Campos required:** `role` (enum: dinâmico, vem do roster)
- **Usado por:** `prismanage-task.mjs` L205-209, `implement-milestone-issues.mjs` L227-231
- **Ação:** **avaliar** — schema dinâmico (enum construído em runtime a partir
  do roster). Não faz sentido centralizar em `schemas.mjs` porque o enum muda
  a cada chamada. **Manter inline** é aceitável; documentar em `schemas.mjs`
  com um comentário "CLASSIFY_SCHEMA é dinâmico, não centralizado" para
  deixar explícito que a ausência é intencional.

---

## Seção 3: Inventário de workflows

5 arquivos em `.claude/workflows/` (não só 2 — o playbook original subestimou;
o inventário real revela a superfície completa de migração).

| Workflow · Fase | Prompt | Instruction | Persona | Schema |
|---|---|---|---|---|
| agent-task · Execute | L84-112 | executor.md | — | EXECUTION_SCHEMA |
| agent-task · Review | L142-177 | code-reviewer-task.md | — | REVIEW_SCHEMA |
| implement-milestone · Discover | ~L140-170 | discover-milestone.md | — | DISCOVERY_SCHEMA |
| implement-milestone · Implement | Phase 4 | pipeline-implementor.md | personaNote | IMPL_SCHEMA |
| implement-milestone · Fix | Phase 5 | issue-fixer.md | personaNote | REVIEW_SCHEMA |
| plan-milestone · Generate | L74-79 | generate-milestone.md | — | GEN_SCHEMA |
| plan-milestone · Plan | L92-146 | planner.md | — | PLAN_SCHEMA |
| plan-milestone · Verify | L147-165 | verify-plan.md | — | VERIFY_SCHEMA |
| prismanage-task · Classify | L210-214 | classifier.md | — | CLASSIFY_SCHEMA |
| prismanage-task · Implement | L247-278 | issue-implementor.md | personaPreamble | IMPL_SCHEMA |
| prismanage-task · Review | L339-355 | pr-reviewer-publish.md | — | REVIEW_SCHEMA |
| review-open-prs · Review | L80-104 | pr-reviewer.md | — | REVIEW_SCHEMA |

### agent-task.mjs

- **Path:** `.claude/workflows/agent-task.mjs`
- **Linhas:** 202
- **Fases (meta.phases):** Execute → Review
- **Prompts hardcoded:**
  - Phase 1 (Execute): linhas 84-112 — cópia literal de `instructions/executor.md`
  - Phase 2 (Review): linhas 142-177 — cópia adaptada de
    `instructions/code-reviewer-task.md`
- **Schemas duplicados:** `EXECUTION_SCHEMA` (18-29), `REVIEW_SCHEMA` (31-52)
- **Instructions que poderia usar:** `executor`, `code-reviewer-task`
- **Ação:** **refatorar** — substituir prompts inline por `loadInstruction`,
  schemas por import canônico. ~70 linhas de inline viram ~10 linhas de
  `loadInstruction` + `import`.
- **Justificativa:** workflow de entrada (usado por `agent-task` no Claude
  Code, é o workflow mais chamado fora do pipeline de issue). Refatorar aqui
  valida o padrão para os outros.

### implement-milestone-issues.mjs

- **Path:** `.claude/workflows/implement-milestone-issues.mjs`
- **Linhas:** 429
- **Fases (meta.phases):** Discover → Isolate → Classify → Implement → Review
- **Prompts hardcoded:**
  - Phase 1 (Discover): linhas ~140-170 — prompt de descoberta de issues
  - Phase 4 (Implement): prompt do pipeline-implementor (worktree isolada)
  - Phase 5 (Review + fix cycle): prompt do issue-fixer (até 2 ciclos)
- **Schemas duplicados:** `DISCOVERY_SCHEMA` (58-82), `IMPL_SCHEMA` (84-97),
  `REVIEW_SCHEMA` (98-118)
- **Helpers duplicados:** `safeJsonParse`, `firstResult`, `runPrismanage` —
  cópias locais de funções que estão em `lib/parsers.mjs` (safeJsonParse,
  firstResult) e que o `prismanage-task.mjs` também re-declara.
- **Instructions que poderia usar:** `discover-milestone`, `pipeline-implementor`,
  `issue-fixer`, `classifier`
- **Ação:** **refatorar** — importar parsers de `lib/parsers.mjs`, schemas de
  `lib/schemas.mjs`, prompts de `loadInstruction`. Redução estimada: ~100
  linhas de duplicação.
- **Justificativa:** é o workflow mais longo (429L) e o que mais duplica. A
  fase de fix cycle (MAX_FIX_CYCLES=2) é a única no repo que implementa o
  loop de revisão — o `issue-fixer.md` já foi desenhado para este caso.

### plan-milestone.mjs

- **Path:** `.claude/workflows/plan-milestone.mjs`
- **Linhas:** 210
- **Fases (meta.phases):** Generate → Plan → Verify
- **Prompts hardcoded:**
  - Phase 1 (Generate): linhas 74-79 — cópia de `instructions/generate-milestone.md`
  - Phase 2 (Plan): linhas 92-146 — cópia de `instructions/planner.md`
  - Phase 2 escalated (fix): linhas 166-182 — cópia de `instructions/issue-replanner.md`
  - Phase 3 (Verify): linhas 147-165 — cópia de `instructions/verify-plan.md`
- **Schemas duplicados:** `GEN_SCHEMA` (38-45), `PLAN_SCHEMA` (47-55),
  `VERIFY_SCHEMA` (57-66)
- **Instructions que poderia usar:** `generate-milestone`, `planner`,
  `issue-replanner`, `verify-plan`
- **Ação:** **refatorar** — todas as 4 fases são candidatas a `loadInstruction`.
  É o workflow mais fácil de migrar: todas as instructions já existem, os
  schemas já estão no `lib/schemas.mjs`, e o fluxo é linear.
- **Justificativa:** 4 prompts inline + 3 schemas duplicados = alto ROI de
  migração. Além disso, o `issue-replanner.md` tem instruções de `sync update-desc`
  que o inline atual não usa — migrar corrige uma lacuna funcional.

### prismanage-task.mjs

- **Path:** `.claude/workflows/prismanage-task.mjs`
- **Linhas:** 409
- **Fases (meta.phases):** Classify → Implement → Push → PR → Review → Done
- **Prompts hardcoded:**
  - Phase 1.5 (Classify): linhas 210-214 — cópia parcial de `instructions/classifier.md`
  - Phase 2 (Implement): linhas 247-278 — cópia literal de
    `instructions/issue-implementor.md`
  - Phase 5 (Review): linhas 339-355 — cópia literal de
    `instructions/pr-reviewer-publish.md`
- **Schemas duplicados:** `IMPL_SCHEMA` (30-46), `REVIEW_SCHEMA` (48-70)
- **Schema local (não canônico):** `CLASSIFY_SCHEMA` (205-209) — dinâmico,
  enum construído do roster (ver Seção 2)
- **Instructions que poderia usar:** `classifier`, `issue-implementor`,
  `pr-reviewer-publish`
- **Ação:** **refatorar** — substituir os 3 prompts inline por `loadInstruction`.
 Atenção: a Phase 1.5 (Classify) é condicional (só roda com roster > 1 papel);
  o `loadInstruction('classifier')` deve ser chamado só nesse ramo.
- **Justificativa:** é o workflow principal do ciclo de issue. As cópias
  literais (Implement, Review) são as mais fáceis de migrar (substituição 1:1).
  A presença do `CLASSIFY_SCHEMA` dinâmico é a única exceção ao padrão de
  consolidação — deve ser documentada, não centralizada.

### review-open-prs.mjs

- **Path:** `.claude/workflows/review-open-prs.mjs`
- **Linhas:** 131
- **Fases (meta.phases):** Discover → Review
- **Prompts hardcoded:**
  - Phase 2 (Review): linhas 80-104 — cópia adaptada de `instructions/pr-reviewer.md`
- **Schemas duplicados:** `REVIEW_SCHEMA` (14-35)
- **Instructions que poderia usar:** `pr-reviewer`
- **Ação:** **refatorar** — substituir o prompt inline por
  `loadInstruction('pr-reviewer', { prNumber, prTitle, branch, repo,
  diffCmd: 'gh pr diff ...', packetBlock, issueNumber })`.
- **Justificativa:** o inline tem `gh pr diff ${pr.number} --repo ${REPO}`
  hardcoded; o instruction aceita `diffCmd` configurável. Migrar permite
  customizar o comando de diff sem editar o workflow (ex.: usar `git diff`
  local em vez de `gh pr diff` em ambientes sem `gh`).

---

## Seção 4: Inventário de agents

6 arquivos em `.claude/agents/`. Todos são templates lidos pelo Agent SDK —
o conteúdo do `.md` vira system prompt do subagente. Nenhum é consumido pelos
workflows em runtime (os workflows usam `agentType` como string, e o Agent SDK
resolve o `.md` correspondente).

> Arquivo `.claude/agents.md` é AUTO-GENERATED (`<!-- AUTO-GENERATED by
> prismanage setup run claude; DO NOT EDIT MANUALLY -->`) — não é inventariado
> aqui porque é artefato de build, não fonte.

| Agent | Papel | Persona | Ação |
|---|---|---|---|
| analista.md | meta-melhoria pós-merge | analista genérico | manter |
| github-implementor.md | implementação de issue | Bruno Teixeira | manter |
| prismanage-orchestrator.md | orquestração de ciclo | Otto Rios | manter |
| pr-reviewer.md | revisão de PR | Rita Salles | manter |
| spec-planner.md | planejamento/arquitetura | Ada Prado | manter |
| test-author.md | TDD (condicional) | test-author genérico | manter |

### analista.md

- **Path:** `.claude/agents/analista.md`
- **Linhas:** 56
- **Tools:** Read, Grep, Glob, Bash (read-only + execução de comandos)
- **Descrição:** subagente de meta-melhoria pós-merge. Roda DEPOIS de
  `prismanage github sync done` — nunca antes, nunca bloqueia. Analisa o ciclo
  encerrado em busca de gaps no PRÓPRIO prismanage (CLI, hooks, docs), NUNCA
  no código de produção do consumidor. Registra achados com `prismanage tools
  make flaw`.
- **Persona correspondente:** nenhuma persona nomeada no roster atual (é o
  papel "analista" genérico, cor amarela).
- **Ação:** **manter** — papel especializado e auto-contido. Não tem
  instruction correspondente porque o system prompt do agent `.md` já é o
  contrato completo.
- **Justificativa:** o analista é invocado manualmente pelo orquestrador após
  `sync done`, não por workflow. Não faz sentido criar uma instruction para ele.

### github-implementor.md

- **Path:** `.claude/agents/github-implementor.md`
- **Linhas:** 220
- **Tools:** Read, Write, Edit, Bash, Glob, Grep (leitura + escrita)
- **Descrição:** subagente que implementa uma issue no repo. Recebe
  issue_number/title/branch, carrega o contrato via `check packet --role
  implementor`, faz checkout da branch, implementa, valida e commita. NÃO faz
  push, NÃO abre PR, NÃO mergeia.
- **Persona correspondente:** **Bruno Teixeira** (Implementador, group
  `implementor`, claudeAgent `github-implementor`, voice "objetivo, direto").
- **Ação:** **manter** — agent template é a fonte única do system prompt do
  implementor. As instructions (`executor`, `issue-implementor`,
  `pipeline-implementor`, `issue-fixer`) complementam o system prompt com
  contexto específico da tarefa — não substituem.
- **Justificativa:** o agent `.md` tem o checklist pré-commit, princípios de
  arquitetura e regras de isolamento — conhecimento permanente. As instructions
  têm o contexto da tarefa específica (issue, branch, vars). Camadas separadas.

### prismanage-orchestrator.md

- **Path:** `.claude/agents/prismanage-orchestrator.md`
- **Linhas:** 214
- **Tools:** Read, Write, Edit, Bash, Glob, Grep
- **Descrição:** orquestrador enxuto do fluxo prismanage. Coordena o ciclo
  issue → branch → implementação → PR → merge usando o CLI prismanage.
  Funciona no Claude Code e serve de referência para o Kimi Code CLI.
- **Persona correspondente:** **Otto Rios** (Orquestrador, group `orchestrator`,
  claudeAgent `prismanage-orchestrator`).
- **Ação:** **manter** — agent template do orquestrador. Não há instruction
  correspondente (o orquestrador é o caller dos workflows, não um executante).
- **Justificativa:** o system prompt do orquestrador tem a política de papéis,
  fases do fluxo e invariantes — é o documento de coordenação que rege todos
  os outros agents.

### pr-reviewer.md

- **Path:** `.claude/agents/pr-reviewer.md`
- **Linhas:** 167
- **Tools:** Read, Grep, Glob, Edit, Write, Bash
- **Descrição:** revisor de PR especialista. Faz diff, identifica bugs e
  retorna verdict (approve/needs_fixes/reject). NÃO mergeia — a mergeagem é
  responsabilidade do orquestrador via `prismanage github sync done`.
- **Persona correspondente:** **Rita Salles** (Revisora, group `reviewer`,
  claudeAgent `pr-reviewer`).
- **Ação:** **manter** — agent template do revisor. As instructions
  (`pr-reviewer`, `pr-reviewer-publish`, `branch-reviewer`, `code-reviewer-task`)
  dão contexto específico (PR, branch, task) para cada invocation.
- **Justificativa:** mesmo caso do `github-implementor.md` — agent `.md` é a
  camada permanente, instructions são a camada de contexto por tarefa.

### spec-planner.md

- **Path:** `.claude/agents/spec-planner.md`
- **Linhas:** 118
- **Tools:** Read, Grep, Glob, Bash, Write, Edit
- **Descrição:** arquiteto sênior que PLANEJA e PREENCHE. Lê o código real,
  decide arquitetura (ports & adapters, factories, camadas) e escreve specs e
  issues-playbook. NÃO implementa código de produção, NÃO faz push/PR/merge.
- **Persona correspondente:** **Ada Prado** (Planejadora, group `planner`,
  claudeAgent `spec-planner`).
- **Ação:** **manter** — agent template do planejador. Instructions
  (`planner`, `issue-replanner`) dão contexto de feature/fase.
- **Justificativa:** igual aos outros — agent `.md` permanente + instructions
  contextuais.

### test-author.md

- **Path:** `.claude/agents/test-author.md`
- **Linhas:** 124
- **Tools:** Read, Write, Edit, Bash, Glob, Grep
- **Descrição:** agente TDD. Escreve o(s) teste(s) que falham ANTES de
  qualquer implementação. Nunca escreve código de produção. Commita SOMENTE
  arquivos de teste e registra o commit-lock (test-lock) no diário da issue.
- **Persona correspondente:** nenhuma persona nomeada no roster atual (é o
  papel "test-author" genérico, cor laranja). Invocado só quando a issue tem
  seção `## TDD`.
- **Ação:** **manter** — agent template do autor de testes. Não há instruction
  correspondente (o system prompt do agent é o contrato; as vars vêm do
  orquestrador).
- **Justificativa:** papel condicional (só com seção `## TDD`), auto-contido.
  Não precisa de instruction separada.

---

## Seção 5: Plano de migração

Tabela de ações concretas. Cada linha é uma mudança atômica. "Depende de" é a
precedência técnica (o que precisa estar pronto antes).

| Peça | De (atual) | Para (target) | Depende de | Prioridade |
|------|-----------|---------------|------------|------------|
| `REVIEW_SCHEMA` inline em `agent-task.mjs` (31-52) | duplicado | `import { REVIEW_SCHEMA } from './lib/schemas.mjs'` | — | F1 |
| `EXECUTION_SCHEMA` inline em `agent-task.mjs` (18-29) | duplicado | `import { EXECUTION_SCHEMA } from './lib/schemas.mjs'` | — | F1 |
| `IMPL_SCHEMA` inline em `prismanage-task.mjs` (30-46) | duplicado | `import { IMPL_SCHEMA } from './lib/schemas.mjs'` | — | F1 |
| `REVIEW_SCHEMA` inline em `prismanage-task.mjs` (48-70) | duplicado | `import { REVIEW_SCHEMA } from './lib/schemas.mjs'` | — | F1 |
| `REVIEW_SCHEMA` inline em `review-open-prs.mjs` (14-35) | duplicado | `import { REVIEW_SCHEMA } from './lib/schemas.mjs'` | — | F1 |
| `DISCOVERY_SCHEMA` inline em `implement-milestone-issues.mjs` (58-82) | duplicado | `import { DISCOVERY_SCHEMA } from './lib/schemas.mjs'`; mover comentário `body` p/ canônico | — | F1 |
| `IMPL_SCHEMA` inline em `implement-milestone-issues.mjs` (84-97) | duplicado | `import { IMPL_SCHEMA } from './lib/schemas.mjs'` | — | F1 |
| `REVIEW_SCHEMA` inline em `implement-milestone-issues.mjs` (98-118) | duplicado | `import { REVIEW_SCHEMA } from './lib/schemas.mjs'` | — | F1 |
| `GEN_SCHEMA` inline em `plan-milestone.mjs` (38-45) | duplicado | `import { GEN_SCHEMA } from './lib/schemas.mjs'` | — | F1 |
| `PLAN_SCHEMA` inline em `plan-milestone.mjs` (47-55) | duplicado | `import { PLAN_SCHEMA } from './lib/schemas.mjs'` | — | F1 |
| `VERIFY_SCHEMA` inline em `plan-milestone.mjs` (57-66) | duplicado | `import { VERIFY_SCHEMA } from './lib/schemas.mjs'` | — | F1 |
| Prompt inline `agent-task.mjs` 84-112 (Execute phase) | hardcoded | `loadInstruction('executor', { task, context, issue, packetBlock })` | F1 (schemas importados) | F2 |
| Prompt inline `agent-task.mjs` 142-177 (Review phase) | hardcoded | `loadInstruction('code-reviewer-task', { task, summary, branch, filesChanged, commits, warnings, packetBlock })` | F1 | F2 |
| Prompt inline `prismanage-task.mjs` 247-278 (Implement phase) | hardcoded | `loadInstruction('issue-implementor', { task, issueNumber, branch, context, personaPreamble })` | F1 | F2 |
| Prompt inline `prismanage-task.mjs` 339-355 (Review phase) | hardcoded | `loadInstruction('pr-reviewer-publish', { prNumber, branch, issueNumber, packetBlock })` | F1 | F2 |
| Prompt inline `prismanage-task.mjs` 210-214 (Classify phase) | hardcoded | `loadInstruction('classifier', { rolesList, issueTitle, context, issueNumber, repo })` | F1 | F3 |
| Prompt inline `review-open-prs.mjs` 80-104 (Review phase) | hardcoded | `loadInstruction('pr-reviewer', { prNumber, prTitle, branch, repo, diffCmd, packetBlock, issueNumber })` | F1 | F3 |
| Prompt inline `plan-milestone.mjs` 74-79 (Generate phase) | hardcoded | `loadInstruction('generate-milestone', { feature, fase })` | F1 | F3 |
| Prompt inline `plan-milestone.mjs` 92-146 (Plan phase) | hardcoded | `loadInstruction('planner', { feature, fase, milestoneNumber, milestoneTitle })` | F1 | F3 |
| Prompt inline `plan-milestone.mjs` 166-182 (Plan escalated) | hardcoded | `loadInstruction('issue-replanner', { feature, fase, milestoneNumber, problems, umbrellaIssue, issuesList })` | F1 | F3 |
| Prompt inline `plan-milestone.mjs` 147-165 (Verify phase) | hardcoded | `loadInstruction('verify-plan', { milestoneNumber, issuesList })` | F1 | F3 |
| Prompt inline `implement-milestone-issues.mjs` (Discover) | hardcoded | `loadInstruction('discover-milestone', { repo, milestoneNumber })` | F1 | F4 |
| Prompt inline `implement-milestone-issues.mjs` (Implement) | hardcoded | `loadInstruction('pipeline-implementor', { issueNumber, issueTitle, workdir, repo, personaNote, milestoneTitle })` | F1 | F4 |
| Prompt inline `implement-milestone-issues.mjs` (fix cycle) | hardcoded | `loadInstruction('issue-fixer', { issueNumber, branch, repo, bugsJson, personaNote, workdir })` | F1 | F4 |
| Helpers `safeJsonParse`/`firstResult` em `implement-milestone-issues.mjs` | duplicado local | `import { safeJsonParse, firstResult } from './lib/parsers.mjs'` | — | F4 |
| `packetBlock` ×2 (`agent-task.mjs` L65, `review-open-prs.mjs` L73) | inline | `lib/packet.mjs` (helper único: monta bloco de contexto por papel) | F1 | F2 |
| `personaPreamble`/`personaNote` ×2 (`prismanage-task.mjs` L230-240, `implement-milestone-issues.mjs`) | inline | `lib/persona.mjs` (helper único: resolve persona do roster e formata preâmbulo) | F1 | F2 |
| `CLASSIFY_SCHEMA` inline em `implement-milestone-issues.mjs` (227-231) | duplicado | alinhar com `prismanage-task.mjs` L205-209 (mesmo enum dinâmico do roster) | — | F4 |
| Documentar `CLASSIFY_SCHEMA` em `lib/schemas.mjs` | inline (dinâmico) | comentário canônico: "enum dinâmico, não centralizar" | — | F5 |

> **Legenda de prioridade:** F1 = schemas; F2 = workflows principais
> (`agent-task`, `prismanage-task`); F3 = workflows secundários
> (`review-open-prs`, `plan-milestone`); F4 = workflow pipeline
> (`implement-milestone-issues`); F5 = documentação residual.

---

## Seção 6: Ordem de execução

Fases da migração, em ordem. Cada fase é um PR independente — a dependência
é real (não adianta migrar prompts sem antes importar os schemas, porque o
`loadInstruction` já pressupõe o loader funcionando, e os schemas são a parte
mais testada).

### F1 — Consolidação de schemas (base)

**Objetivo:** todos os workflows importam schemas de `lib/schemas.mjs` em vez
de re-declarar inline. Zero mudança de comportamento — só troca de origem.

**Escopo:** 12 imports a adicionar em 5 arquivos. Mover comentário do
`DISCOVERY_SCHEMA` (sobre `body` não ser schematizado) da cópia inline para
o schema canônico.

**Depende de:** nada (primeira fase).

**Gates:** `node --test .claude/workflows/__tests__/schemas.test.mjs` (já
existe, deve continuar passando); `node --test .claude/workflows/__tests__/`
(todos os testes de workflow).

**Critério de sucesso:** `grep -rn "type: 'object'" .claude/workflows/*.mjs`
não retorna mais schemas duplicados — só `CLASSIFY_SCHEMA` (documentado como
exceção dinâmica).

### F2 — Migração de prompts nos workflows principais

**Objetivo:** `agent-task.mjs` e `prismanage-task.mjs` usam `loadInstruction`
em vez de strings inline.

**Escopo:** 4 prompts a substituir (`executor`, `code-reviewer-task`,
`issue-implementor`, `pr-reviewer-publish`).

**Depende de:** F1 (schemas já importados; a migração de prompts é ortogonal,
mas faz sentido fazer na mesma PR ou logo após, pra não ter 2 PRs mexendo no
mesmo arquivo).

**Gates:** snapshot tests dos prompts renderizados (já existem em
`.claude/workflows/__tests__/instructions.test.mjs`); teste manual do fluxo
`agent-task` e `prismanage-task` (rodar o workflow numa issue real).

**Critério de sucesso:** zero strings de prompt > 10 linhas em `.mjs`; todo
prompt > 10 linhas vive em `.claude/instructions/*.md`.

### F3 — Migração de prompts nos workflows secundários

**Objetivo:** `review-open-prs.mjs` e `plan-milestone.mjs` usam
`loadInstruction`.

**Escopo:** 5 prompts a substituir (`pr-reviewer`, `classifier`,
`generate-milestone`, `planner`, `issue-replanner`, `verify-plan`).

**Depende de:** F1.

**Gates:** snapshot tests + teste manual de `plan-milestone` (rodar o
workflow numa spec real).

**Critério de sucesso:** `plan-milestone.mjs` passa de 210L para ~150L
(economia de ~60L de strings inline).

### F4 — Migração do pipeline de milestone

**Objetivo:** `implement-milestone-issues.mjs` usa `loadInstruction` e
importa parsers de `lib/parsers.mjs`.

**Escopo:** 3 prompts (`discover-milestone`, `pipeline-implementor`,
`issue-fixer`) + 2 imports de parsers (`safeJsonParse`, `firstResult`).

**Depende de:** F1, F2 (o pipeline usa os mesmos schemas e instructions
migrados nas fases anteriores — testar depois de F2 valida o padrão).

**Gates:** teste manual do pipeline completo (milestone com 2-3 issues em
série). Esse é o workflow mais complexo (429L) — a migração é a última
porque exige mais confiança no padrão.

**Critério de sucesso:** `implement-milestone-issues.mjs` passa de 429L para
~300L. Ciclo de fix (MAX_FIX_CYCLES=2) funcionando com `issue-fixer.md`.

### F5 — Documentação residual e limpeza

**Objetivo:** documentar exceções, remover dead code, validar snapshots.

**Escopo:**
- Adicionar comentário em `lib/schemas.mjs` sobre `CLASSIFY_SCHEMA` ser
  dinâmico (não centralizar).
- Revisar snapshot tests de instructions (ver se as instruções migradas
  batem com os prompts inline originais — devem ser idênticos, menos
  espaços em branco).
- Remover imports não usados nos workflows (ex.: imports de `node:fs` se
  o workflow não lê mais arquivos diretamente).

**Depende de:** F1, F2, F3, F4 (todas as migrações anteriores).

**Gates:** `node --test .claude/workflows/__tests__/` (tudo verde);
busca por marcadores de pendência no documento (zero ocorrências de
marcadores de pendência em `docs/milestones/workflows-v2-migration-map.md`).

**Critério de sucesso:** documentação do estado final, zero dívida técnica
relativa a esta migração.

---

## Apêndice: matriz de correspondência (instruction ↔ workflow)

Visão consolidada de qual instruction vai para qual workflow. Ajuda a
visualizar o "de → para" de cada migração.

| Instruction | Workflow atual (inline) | Fase no workflow |
|-------------|------------------------|------------------|
| `branch-reviewer.md` | (sem correspondente) | — |
| `classifier.md` | `prismanage-task.mjs` 210-214 | Classify |
| `code-reviewer-task.md` | `agent-task.mjs` 142-177 | Review |
| `discover-milestone.md` | `implement-milestone-issues.mjs` ~140-170 | Discover |
| `executor.md` | `agent-task.mjs` 84-112 | Execute |
| `generate-milestone.md` | `plan-milestone.mjs` 74-79 | Generate |
| `issue-fixer.md` | `implement-milestone-issues.mjs` (fix cycle) | Review (fix) |
| `issue-implementor.md` | `prismanage-task.mjs` 247-278 | Implement |
| `issue-replanner.md` | `plan-milestone.mjs` 166-182 | Plan (escalated) |
| `pipeline-implementor.md` | `implement-milestone-issues.mjs` (Phase 4) | Implement |
| `planner.md` | `plan-milestone.mjs` 92-146 | Plan |
| `pr-reviewer.md` | `review-open-prs.mjs` 80-104 | Review |
| `pr-reviewer-publish.md` | `prismanage-task.mjs` 339-355 | Review |
| `verify-plan.md` | `plan-milestone.mjs` 147-165 | Verify |

> **Cobertura:** 13 de 14 instructions têm correspondente inline em algum
> workflow. A exceção é `branch-reviewer.md` (revisão pré-PR, caso legítimo
> sem workflow dedicado hoje — manter como instruction avulsa).

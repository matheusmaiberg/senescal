---
feature: "registry-phases"
type: prd
title: "Registry Consolidado + Agent Phases — PRD"
status: draft
owner: "Matheus (humano coordenador)"
updated: "2026-08-06"
created: "2026-08-06"
scope: ".prismanage/registry/ + packages/cli/src/agent/phase/"
aliases: ["registry-phases-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Registry Consolidado + Agent Phases

## 1. Problema e contexto

O prismanage tem **estado fragmentado** em múltiplos arquivos `.prismanage/`:

| Arquivo | Conteúdo | Módulo que lê |
|---|---|---|
| `.prismanage/sessions.json` | `{sessions: []}` (schema vazio) | `src/agent/lib/session-registry.mjs` |
| `.prismanage/agents-state.json` | `{agents: [...]}` (58 agentes com session_id, worktree_path, active_issue) | `src/agent/lib/state.mjs` |
| `.prismanage/agents.json` | `{personas: {...}}` (7 personas estáticas) | `src/lib/agents-registry.mjs` |
| `.prismanage/config.json` | Config geral (site, repo, paths, githubProject, issues, agents, git, specs) | vários |
| `.prismanage/milestone-active.json` | `{number: 23, title: "..."}` | vários |

**Problemas causados:**
1. **Hooks não sabem em qual fase o agent está** → mensagens genéricas, não contextuais
2. **Comandos são "burros"** → não sabem o que veio antes nem o que vem depois
3. **Radar de colisão limitado** → detecta overlap por arquivo, não por session/agent/phase
4. **Fluxos múltiplos não suportados** → docs, chores, issues seguem o mesmo fluxo genérico
5. **Comandos antigos vs novos** → não há como saber quais são usados (deprecar com segurança)
6. **Múltiplas fontes de verdade** → 3 arquivos para dados de sessão (sessions.json, agents-state.json, agents.json) geram drift

**Quem sente:**
- **Humano coordenador** → perde tempo entendendo o que cada comando faz
- **Agentes** → não sabem em qual fase estão, não recebem dicas contextuais
- **Hooks** → bloqueiam ou avisam de forma genérica, não inteligente

**Por que agora:**
- Docs de operações estão sendo criados (visao-geral.md, gates-e-hooks.md, recuperacao.md)
- Percebemos que o fluxo de docs (fora de issues) não é suportado
- É o momento certo para consolidar a arquitetura de estado

## 2. Objetivos e não-objetivos

**Objetivos:**
1. ✅ Criar registry consolidado em `.prismanage/registry/` (4 arquivos JSON versionados)
2. ✅ Criar módulos novos (`registry-sessions.mjs`, `registry-worktrees.mjs`, `registry-agents.mjs`, `registry-milestones.mjs`) que SUBSTITUEM os antigos (session-registry.mjs, state.mjs, agents-registry.mjs)
3. ✅ Migrar dados existentes para `.prismanage/registry/` e deletar antigos
4. ✅ Implementar comando `agent phase` com 11 fases (discover → review)
5. ✅ Integrar hooks com registry (mensagens contextuais baseadas em fase)
6. ✅ Implementar estratégia "stale" com critérios objetivos ("<5 usos/mês após 60 dias = candidato a deprecar")
7. ✅ Melhorar radar de colisão (interligar sessions ↔ worktrees ↔ agents ↔ phases)

**Não-objetivos:**
- ⛔ Quebrar comandos existentes (compatibilidade total durante migração)
- ⛔ Deprecar comandos antigos sem evidência de uso (monitorar 60 dias antes)
- ⛔ Mudar arquitetura de ports & adapters (manter ISP — módulos segregados por domínio)
- ⛔ Atomicidade cross-file (cada arquivo é self-contained, sem joins)

**Critérios de sucesso:**
- Registry criado em `.prismanage/registry/` com 4 arquivos JSON versionados
- Módulos novos funcionando (registry-*.mjs) substituindo antigos (session-registry.mjs, state.mjs, agents-registry.mjs)
- Dados existentes migrados sem perda
- Comando `agent phase` funcionando (11 fases + current + next)
- Hooks mostram mensagens contextuais (leem registry)
- Zero comandos quebrados (compatibilidade total)
- Critérios de stale definidos e monitorados

## 3. Estado atual (factual, com base no código)

### 3.1 Arquivos de estado existentes

| Arquivo | Schema | Módulo | Status |
|---|---|---|---|
| `.prismanage/sessions.json` | `{sessions: []}` | `src/agent/lib/session-registry.mjs` | Schema vazio, módulo em produção |
| `.prismanage/agents-state.json` | `{agents: [{session_id, persona?, worktree_path?, active_issue?, last_heartbeat?}]}` | `src/agent/lib/state.mjs` | 58 agentes ativos |
| `.prismanage/agents.json` | `{personas: {role: {name, title?, voice?, ...}}}` | `src/lib/agents-registry.mjs` | 7 personas estáticas |
| `.prismanage/config.json` | Config geral (site, repo, paths, githubProject, issues, agents, git, specs) | vários | Em produção |
| `.prismanage/milestone-active.json` | `{number: 23, title: "master-fixo/f1 — Defesa-em-profundidade do modelo master-fixo"}` | vários | Em produção |

### 3.2 Módulos de código existentes (serão substituídos)

| Módulo | Responsabilidade | Ports & Adapters | Status |
|---|---|---|---|
| `src/agent/lib/session-registry.mjs` | Port `SessionRegistry` + `PersonaSource`, adapter `JsonFileSessionRegistry`, file locking, atomic writes, round-robin | ISP (ports segregados) | Em produção |
| `src/agent/lib/state.mjs` | `AgentStateStore`, read-modify-write com tmp+rename | ISP (só I/O) | Em produção |
| `src/lib/agents-registry.mjs` | Personas versionadas, fallback para config.json com warning | ISP (só leitura) | Em produção |

**Nota:** Estes módulos já praticam ports & adapters (ISP). A spec cria módulos NOVOS (`registry-*.mjs`) que substituem os antigos, não os estende. Os antigos são deletados após migração.

### 3.3 Comandos existentes (podem ser afetados)

```bash
# Agentes/worktrees
prismanage agent sync start/finish/merge/remove
prismanage agent check list/status/persona/session
prismanage agent sync detach/prune

# Sync
prismanage github sync start/push/pr/done/review/state
prismanage github check context/queue/playbook/gates/reviews/pr-issues
```

### 3.4 Lacunas

- Não há `phase` no estado de sessão (módulos existentes não rastreiam fase)
- Não há `worktrees.json` dedicado (worktree_path está em agents-state.json, mas sem status)
- Não há `milestones.json` dedicado (milestone-active.json tem só o ativo, não histórico)
- Comandos não sabem em qual fase estão
- Hooks não leem estado de sessão para mensagens contextuais
- 3 arquivos para dados de sessão geram risco de drift

## 4. Solução proposta

### 4.1 Arquitetura de camadas (ports & adapters — ISP)

```
┌──────────────────────────────────────────────┐
│   Camada de Orquestração                     │
│   (CLI, Hooks, Agents, Workflows)            │
└──────────────────────────────────────────────┘
                      ↓
┌──────────────────────────────────────────────┐
│   Camada de Registry (PORTS)                 │
│   packages/cli/src/agent/phase/              │
│   ├── registry-sessions.mjs  (Port + Adapter)│
│   ├── registry-worktrees.mjs (Port + Adapter)│
│   ├── registry-agents.mjs    (Port + Adapter)│
│   └── registry-milestones.mjs(Port + Adapter)│
└──────────────────────────────────────────────┘
                      ↓
┌──────────────────────────────────────────────┐
│   Persistência (ADAPTERS)                    │
│   .prismanage/registry/                      │
│   ├── sessions.json    (fase, type, links)   │
│   ├── worktrees.json   (status, branch, etc) │
│   ├── agents.json      (ativos, personas)    │
│   └── milestones.json  (ativo, fases)        │
└──────────────────────────────────────────────┘
```

**Princípios:**
- **ISP (Interface Segregation):** cada módulo (`registry-*.mjs`) é responsável por UM domínio (sessions, worktrees, agents, milestones). Não há god-module.
- **Ports & Adapters:** cada módulo tem Port (interface em JSDoc) + Adapter (implementação JSON-file). Trocável por outro backend sem tocar nos consumidores.
- **Design sem atomicidade cross-file:** cada arquivo é self-contained, sem joins entre arquivos. Comandos leem múltiplos arquivos mas não exigem consistência cross-file. Write atômico por arquivo (tmp+rename+lock).
- **Módulos novos substituem antigos:** `registry-sessions.mjs` substitui `session-registry.mjs`, `registry-agents.mjs` substitui `state.mjs` + `agents-registry.mjs`, `registry-milestones.mjs` é novo.

### 4.2 Schema do registry

**sessions.json:**
```json
{
  "version": 1,
  "sessions": {
    "<sessionId>": {
      "id": "abc123",
      "type": "issue | docs | chore",
      "phase": "discover | context | create | validate | start | implement | gates | commit | push | pr | review",
      "worktreeId": "wt-xyz",
      "agentId": "agent-123",
      "milestoneId": 23,
      "issueId": 123,
      "startedAt": "2026-08-06T02:00:00Z",
      "updatedAt": "2026-08-06T03:00:00Z"
    }
  }
}
```

**worktrees.json:**
```json
{
  "version": 1,
  "worktrees": {
    "<worktreeId>": {
      "id": "wt-xyz",
      "branch": "refactor/issue-436",
      "path": "/path/to/worktree",
      "status": "active | merged | removed",
      "sessionId": "abc123",
      "createdAt": "2026-08-06T02:00:00Z",
      "mergedAt": null
    }
  }
}
```

**agents.json:**
```json
{
  "version": 1,
  "agents": {
    "<agentId>": {
      "id": "agent-123",
      "persona": "orquestrador",
      "personaName": "Otto Rios",
      "provider": "anthropic",
      "status": "active | finished",
      "sessionId": "abc123",
      "worktreeId": "wt-xyz",
      "activeIssue": 436,
      "lastSeenAt": "2026-08-06T03:00:00Z"
    }
  },
  "personas": {
    "orquestrador": { "name": "Otto Rios", "title": "Orquestração", ... }
  }
}
```

**milestones.json:**
```json
{
  "version": 1,
  "milestones": {
    "<milestoneId>": {
      "id": 23,
      "title": "master-fixo/f1 — Defesa-em-profundidade do modelo master-fixo",
      "status": "active | closed",
      "phases": {
        "discover": 5,
        "context": 3,
        "implement": 10
      },
      "createdAt": "2026-08-01T00:00:00Z",
      "updatedAt": "2026-08-06T03:00:00Z"
    }
  }
}
```

### 4.3 Comando `agent phase`

**11 fases (enum fechado):**

```bash
prismanage agent phase discover    # fase 1 — descobrir necessidade
prismanage agent phase context     # fase 2 — check context + queue
prismanage agent phase create      # fase 3 — criar issue com playbook
prismanage agent phase validate    # fase 4 — check playbook + gates
prismanage agent phase start       # fase 5 — sync start (branch)
prismanage agent phase implement   # fase 6 — implementador codifica
prismanage agent phase gates       # fase 7 — tsc + testes + prisma validate
prismanage agent phase commit      # fase 8 — git add + commit
prismanage agent phase push        # fase 9 — sync push
prismanage agent phase pr          # fase 10 — sync pr
prismanage agent phase review      # fase 11 — pr-reviewer
```

**Meta-comandos (não são fases):**

```bash
prismanage agent phase current     # mostra fase atual da sessão
prismanage agent phase next        # avança para próxima fase + sugere próximo comando
```

**Nota:** "done" NÃO é fase — é estado final (quando review = approve + sync done). O fluxo termina na fase "review" com verdict "approve".

### 4.4 Estratégia "stale" (critérios objetivos)

**Critério de depreciação:**
- Comando marcado como "stale" (flag `--legacy`) é logado em `.prismanage/registry/usage.log`
- Após 60 dias, se comando tem <5 usos/mês → candidato a deprecar
- Humano decide: deprecar, manter, ou remover flag `--legacy`

**Comandos candidatos a "stale" (a validar com dados reais):**
- `prismanage agent sync start` (substituído por `agent phase start`?)
- `prismanage github sync push` (substituído por `agent phase push`?)
- `prismanage github sync pr` (substituído por `agent phase pr`?)

**Nota:** Estes comandos NÃO são deprecados agora. A estratégia "stale" apenas monitora uso por 60 dias. Decisão de deprecar é humana, baseada em dados.

## 5. Requisitos

**Funcionais:**
1. Registry deve persistir estado de sessões, worktrees, agents, milestones em `.prismanage/registry/`
2. Módulos novos (`registry-*.mjs`) devem substituir antigos (session-registry.mjs, state.mjs, agents-registry.mjs)
3. Comando `agent phase` deve atualizar fase no registry
4. Hooks devem ler registry e mostrar mensagens contextuais (baseadas em fase)
5. Estratégia "stale" deve logar uso de comandos antigos com critérios objetivos
6. Radar de colisão deve interligar sessions ↔ worktrees ↔ agents ↔ phases

**Não-funcionais:**
- **Performance:** leitura de registry < 100ms
- **Confiabilidade:** write atômico por arquivo (tmp+rename+lock); design sem atomicidade cross-file
- **Compatibilidade:** comandos antigos continuam funcionando durante migração
- **Segurança:** registry não expõe dados sensíveis (tokens, senhas); `.prismanage/registry/` é gitignored

## 6. Decisões tomadas

Ver [decisions.md](decisions.md) para detalhes. Resumo:

1. **Schema:** completo (mínimo + timestamps + links) — D-01
2. **Stale:** critérios objetivos ("<5 usos/mês após 60 dias = candidato a deprecar") — D-02
3. **Migração:** migrar dados existentes, deletar antigos — D-03
4. **Compatibilidade:** deprecar gradualmente (warning por 60 dias, depois deprecar) — D-04
5. **Phases:** 11 fases (discover..review), "done" não é fase, "current"/"next" são meta-comandos — D-05
6. **Rollback:** cada fase tem rollback independente — D-06
7. **Validação:** orquestrador revisa correções manualmente (sem subagentes) — D-07
8. **Arquitetura:** módulos segregados (ISP), não god-module — D-08
9. **Atomicidade:** design sem atomicidade cross-file (cada arquivo self-contained) — D-09
10. **Módulos:** novos (`registry-*.mjs`) substituem antigos (session-registry.mjs, state.mjs, agents-registry.mjs) — D-10

## 7. Fases de entrega

**Fase 1: Schema do Registry** (baixo risco, 1 dia)
- Criar `.prismanage/registry/` com 4 arquivos JSON versionados (schema vazio)
- Zero impacto em comandos existentes
- Validação: `cat` nos 4 arquivos + `jq .`

**Fase 2: Migração de dados** (risco médio, 2 dias)
- Migrar `.prismanage/sessions.json` → `.prismanage/registry/sessions.json` (adicionar campos phase/type/links)
- Migrar `.prismanage/agents-state.json` → `.prismanage/registry/agents.json`
- Migrar `.prismanage/agents.json` (personas) → `.prismanage/registry/agents.json` (campo personas)
- Criar `.prismanage/registry/worktrees.json` do zero (ler `git worktree list`)
- Criar `.prismanage/registry/milestones.json` do zero (ler milestone-active.json)
- Manter arquivos antigos por 60 dias (compatibilidade)
- Validação: comandos antigos continuam funcionando

**Fase 3: Módulos novos** (risco médio-alto, 3 dias)
- Criar `packages/cli/src/agent/phase/registry-sessions.mjs` (substitui session-registry.mjs)
- Criar `packages/cli/src/agent/phase/registry-worktrees.mjs` (novo)
- Criar `packages/cli/src/agent/phase/registry-agents.mjs` (substitui state.mjs + agents-registry.mjs)
- Criar `packages/cli/src/agent/phase/registry-milestones.mjs` (novo)
- Cada módulo: Port (typedef JSDoc) + Adapter (JSON-file) + Factory function
- Validação: `tsc --noEmit` + testes unitários

**Fase 4: Comando `agent phase`** (risco médio-alto, 2 dias)
- Criar `packages/cli/src/agent/phase/phase.mjs` — enum de 11 fases + tabela de transições válidas
- Criar `packages/cli/src/agent/phase/index.mjs` — comando CLI `agent phase <fase>`
- Criar `agent phase current` + `agent phase next` (meta-comandos)
- Integrar com registry (atualizar fase em sessions.json)
- Validação: `agent phase current` mostra fase correta

**Fase 5: Integração com hooks** (risco alto, 2 dias)
- Modificar `.claude/hooks/*.mjs` (session-guard.mjs, pretool-guard.mjs) para ler registry via helper
- Criar helper `packages/cli/src/agent/phase/registry-helper.mjs` (leitura lazy do registry)
- Hooks mostram mensagens contextuais baseadas em fase
- Validação: hooks mostram mensagens com fase atual + próximo comando

**Fase 6: Estratégia "stale"** (risco médio, 1 dia)
- Adicionar flag `--legacy` em comandos antigos
- Criar `packages/cli/src/agent/phase/usage-logger.mjs` (log em usage.log)
- Critério: "<5 usos/mês após 60 dias = candidato a deprecar"
- Validação: `cat usage.log` mostra logs

**Fase 7: Limpeza** (risco baixo, 1 dia)
- Deletar módulos antigos: session-registry.mjs, state.mjs, agents-registry.mjs
- Deletar arquivos antigos: .prismanage/sessions.json, agents-state.json, agents.json (após 60 dias)
- Atualizar consumidores para usar módulos novos
- Validação: `tsc --noEmit` + testes de integração

**Fase 8: Validação final** (risco baixo, 1 dia)
- Orquestrador revisa diff de todas as fases
- Testes de integração (comandos antigos vs novos)
- Validação: zero comandos quebrados

## 8. Riscos e mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|
| Registry corrompe dados | Baixa | Alto | Write atômico por arquivo (tmp+rename+lock) |
| Comandos antigos quebram | Média | Alto | Manter arquivos antigos por 60 dias (compatibilidade) |
| Hooks bloqueiam trabalho | Média | Alto | Rollback rápido (restaurar .mjs antigo) |
| Estratégia "stale" deprecia comando usado | Baixa | Médio | Critério objetivo (<5 usos/mês após 60 dias), decisão humana |
| Phases conflitam com comandos existentes | Média | Médio | `agent phase` é META-COMANDO (atualiza fase), não substitui comandos de sync |
| Migração perde dados | Baixa | Alto | Backup antes de migrar, validação pós-migração |
| Atomicidade cross-file | Média | Médio | Design sem atomicidade cross-file (cada arquivo self-contained) |

## 9. Relacionados

- [desacoplamento-pragmatico.md](packages/cli/docs/desacoplamento-pragmatico.md) — plano canônico de arquitetura
- [ears.md](ears.md) — requisitos EARS
- [tasks.md](tasks.md) — tarefas de implementação
- [status.md](status.md) — status vivo
- [decisions.md](decisions.md) — decisões arquiteturais
- [context.md](context.md) — onboarding para agentes

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md)

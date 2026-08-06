---
feature: "registry-phases"
type: prd
title: "Registry Consolidado + Agent Phases — PRD"
status: draft
owner: "Matheus (humano coordenador)"
updated: "2026-08-06"
created: "2026-08-06"
scope: ".prismanage/registry/ + src/agent/phase/"
aliases: ["registry-phases-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Registry Consolidado + Agent Phases

## 1. Problema e contexto

O prismanage atualmente tem **estado fragmentado** em múltiplos arquivos `.prismanage/`:
- `agents.json` — personas (templates, não agentes ativos)
- `config.json` — configuração
- `falhas.md` — inventário de falhas
- `work/` — diretório de trabalho

**Falta:** registry consolidado para sessões, worktrees, agentes e milestones.

**Problemas causados:**
1. **Hooks não sabem em qual fase o agent está** → mensagens genéricas, não contextuais
2. **Comandos são "burros"** → não sabem o que veio antes nem o que vem depois
3. **Radar de colisão limitado** → detecta overlap por arquivo, não por session/agent
4. **Fluxos múltiplos não suportados** → docs, chores, issues seguem o mesmo fluxo (11 fases)
5. **Comandos antigos vs novos** → não há como saber quais são usados (deprecar com segurança)

**Quem sente:**
- **Humano coordenador** → perde tempo entendendo o que cada comando faz
- **Agentes** → não sabem em qual fase estão, não recebem dicas contextuais
- **Hooks** → bloqueiam ou avisam de forma genérica, não inteligente

**Por que agora:**
- Estamos criando docs de operações (visao-geral.md, ciclo-de-vida.md, etc.)
- Percebemos que o fluxo de docs (fora de issues) não é suportado
- É o momento certo para refatorar a arquitetura de estado

## 2. Objetivos e não-objetivos

**Objetivos:**
1. ✅ Criar registry consolidado em `.prismanage/registry/` (sessions, worktrees, agents, milestones)
2. ✅ Implementar comando `agent phase` com 11 fases (discover → review)
3. ✅ Integrar hooks com registry (mensagens contextuais)
4. ✅ Implementar estratégia "stale" para comandos antigos (monitorar uso antes de deprecar)
5. ✅ Melhorar radar de colisão (interligar sessions ↔ worktrees ↔ agents)

**Não-objetivos:**
- ⛔ Quebrar comandos existentes (compatibilidade total)
- ⛔ Migrar dados existentes de uma vez (migração gradual)
- ⛔ Deprecar comandos antigos sem evidência de uso (strategy "stale")
- ⛔ Mudar arquitetura de agents/hooks (só adicionar camada de registry)

**Critérios de sucesso:**
- Registry criado e funcional (4 arquivos JSON)
- Comando `agent phase` funcionando (11 fases + current + next)
- Hooks mostram mensagens contextuais (lêem registry)
- Zero comandos quebrados (compatibilidade total)
- `usage.log` monitora uso de comandos antigos (2 semanas)

## 3. Estado atual (factual, com base no código)

**Estrutura atual `.prismanage/`:**
```
.prismanage/
├── agents.json      ← personas (templates, não agentes ativos)
├── config.json      ← configuração
├── falhas.md        ← inventário de falhas
└── work/            ← diretório de trabalho
```

**Comandos existentes (podem ser afetados):**
```bash
# Agentes/worktrees
prismanage agent sync start/finish/merge/remove
prismanage agent check list/status/persona/session
prismanage agent sync detach/prune

# Sync
prismanage github sync start/push/pr/done/review/state
prismanage github check context/queue/playbook/gates/reviews/pr-issues
```

**Lacunas:**
- Não há `sessions.json` (sessões ativas com fase)
- Não há `worktrees.json` (worktrees ativas com status)
- Não há `milestones.json` (milestones com fases)
- Comandos não sabem em qual fase estão
- Hooks não leêm estado de sessão

## 4. Solução proposta

**Arquitetura de camadas (ports & adapters):**

```
┌──────────────────────────────────────────────┐
│   Camada de Orquestração                     │
│   (CLI, Hooks, Agents, Workflows)            │
└──────────────────────────────────────────────┘
                      ↓
┌──────────────────────────────────────────────┐
│   Camada de Registry (PORTS)                 │
│   .prismanage/registry/                      │
│   ├── sessions.json    (fase, type, links)   │
│   ├── worktrees.json   (status, branch, etc) │
│   ├── agents.json      (ativos, personas)    │
│   └── milestones.json  (ativo, fases)        │
└──────────────────────────────────────────────┘
        ↓                    ↓
┌──────────────────┐  ┌──────────────────┐
│  Git Adapter     │  │  IDE Adapter     │
│  (ADAPTER)       │  │  (ADAPTER)       │
│  - git commands  │  │  - Claude hooks  │
│  - gh commands   │  │  - Kimi commands │
│  - PR/issue API  │  │  - status updates│
└──────────────────┘  └──────────────────┘
```

**Schema do registry:**

`sessions.json`:
```json
{
  "version": 1,
  "sessions": {
    "<sessionId>": {
      "id": "abc123",
      "type": "issue | docs | chore",
      "phase": "discover | context | create | validate | start | implement | gates | commit | push | pr | review | done",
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

**Comando `agent phase`:**
```bash
prismanage agent phase discover    # fase 1
prismanage agent phase context     # fase 2
prismanage agent phase create      # fase 3
prismanage agent phase validate    # fase 4
prismanage agent phase start       # fase 5
prismanage agent phase implement   # fase 6
prismanage agent phase gates       # fase 7
prismanage agent phase commit      # fase 8
prismanage agent phase push        # fase 9
prismanage agent phase pr          # fase 10
prismanage agent phase review      # fase 11
prismanage agent phase current     # mostra fase atual
prismanage agent phase next        # avança para próxima
```

## 5. Requisitos

**Funcionais:**
1. Registry deve persistir estado de sessões, worktrees, agents, milestones
2. Comando `agent phase` deve atualizar fase no registry
3. Hooks devem ler registry e mostrar mensagens contextuais
4. Estratégia "stale" deve logar uso de comandos antigos
5. Radar de colisão deve interligar sessions ↔ worktrees ↔ agents

**Não-funcionais:**
- **Performance:** leitura de registry < 100ms
- **Confiabilidade:** zero perda de dados (atomic writes)
- **Compatibilidade:** comandos antigos continuam funcionando
- **Segurança:** registry não expõe dados sensíveis (tokens, senhas)

## 6. Decisões pendentes (💬)

1. **Schema exato do registry:** campos obrigatórios vs opcionais?
2. **Comandos "stale":** quais comandos antigos marcar como stale?
3. **Migração:** migrar dados existentes ou começar do zero?
4. **Compatibilidade:** manter comandos antigos para sempre ou deprecar após 2 semanas?
5. **Phases:** as 11 fases estão corretas? Falta alguma? Sobra alguma?

Ver [decisions.md](decisions.md) para detalhes.

## 7. Fases de entrega

**Fase 1: Schema do Registry** (baixo risco, 1 dia)
- Criar `.prismanage/registry/` com 4 arquivos JSON
- Zero impacto em comandos existentes
- Validação: `cat` nos 4 arquivos

**Fase 2: Migração de dados** (risco médio, 2 dias)
- Migrar `.prismanage/agents.json` → `.prismanage/registry/agents.json`
- Criar worktrees.json do zero (ler `git worktree list`)
- Manter compatibilidade (symlink ou cópia)
- Validação: comandos antigos continuam funcionando

**Fase 3: Comando `agent phase`** (risco médio-alto, 3 dias)
- Criar 11 subcomandos `agent phase <fase>`
- Criar `agent phase current` + `agent phase next`
- Integrar com registry (atualizar fase)
- Validação: `agent phase current` mostra fase correta

**Fase 4: Integração com hooks** (risco alto, 2 dias)
- Modificar `.claude/hooks/config.json` → mensagens leêm registry
- Criar helper `lib/registry.mjs`
- Validação: hooks mostram mensagens contextuais

**Fase 5: Estratégia "stale"** (risco médio, 1 dia)
- Adicionar flag `--legacy` em comandos antigos
- Log de uso em `usage.log`
- Validação: `cat usage.log` mostra logs

**Fase 6: Validação com subagentes** (risco baixo, 1 dia)
- pr-reviewer revisa diff de cada fase
- analista analisa riscos
- qa-bot roda testes de integração

## 8. Riscos e mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|
| Registry corrompe dados | Baixa | Alto | Atomic writes + backup antes de migrar |
| Comandos antigos quebram | Média | Alto | Compatibilidade total (symlink/cópia) |
| Hooks bloqueiam trabalho | Média | Alto | Rollback rápido (restaurar config.json) |
| Estratégia "stale" deprecia comando usado | Baixa | Médio | Monitorar 2 semanas antes de deprecar |
| Phases conflitam com comandos existentes | Média | Médio | Testes de integração (qa-bot) |

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md)

# Proposta 02 — Integração milestone ↔ sistema de fases

**Status:** proposta · rascunho v1 para revisão humana
**Data:** 2026-08-06
**Autor:** orquestrador (Matheus + Claude)
**Dependência upstream:** proposta01 (fases.proposta01.md) + spec `registry-phases` (PR #442)
**Escopo:** `packages/cli/src/agent/phase/*.mjs` + `packages/cli/src/agent/lib/`

---

## 1. Contexto

O PR #442 entregou o sistema de fases (11 fases: discover → context → create → validate → start → implement → gates → commit → push → pr → review). A proposta01 detalha como tornar hooks e commands phase-aware.

**Gap identificado:** o sistema de fases foi desenhado para **uma issue por vez**. Não há conceito de **modo milestone** (orquestrar múltiplas issues do milestone em sequência ou paralelo).

**Estado atual do prismanage:**
- `check queue` — mostra fila ordenada de issues do milestone (por dependências)
- `check plan` — dashboard do milestone (progresso, issues, PRs)
- `sync start <issue>` — inicia uma issue específica
- `check playbook <N>` — valida se issue está pronta

**Fluxo atual (manual):**
```
1. humano roda: prismanage github check queue
2. humano vê: próxima READY é #436
3. humano roda: prismanage github sync start 436
4. humano implementa #436 (fases 3-11)
5. humano mergeia #436
6. humano repete: volta ao passo 1 para próxima issue
```

**Problema:** humano é o orquestrador — precisa lembrar de repetir o ciclo para cada issue do milestone.

---

## 2. Proposta: milestone como modo de operação

### 2.1 Dois modos de operação

| Modo | Escopo | Quando usar |
|---|---|---|
| **single-issue** (atual) | 11 fases para UMA issue | Issue avulsa, bug fix, feature pequena |
| **milestone** (novo) | Loop de 11 fases para CADA issue do milestone | Feature grande dividida em sub-issues, épico |

### 2.2 Como encaixar nas fases

**Fase 1 (discover) — escolha do modo:**

```bash
prismanage agent phase discover
# Sistema pergunta: "issue única ou milestone?"
# Opção A: issue única → humano fornece substring/número
# Opção B: milestone → sistema carrega fila do milestone
```

**Fase 2 (context) — contexto do modo:**

```
Se modo milestone:
  🎯 Milestone #9 "Phase-aware hooks" (12 issues)
  ████████░░░░ 8/12 issues fechadas
  Próxima: #436 "Criar phase-context.mjs" (READY)
  Bloqueadas: #437 (depende de #436), #438 (depende de #437)

Se modo single-issue:
  🎯 Issue #436 "Criar phase-context.mjs"
  Branch: refactor/issue-436
  Status: READY
```

**Fases 3-11 — loop para cada issue (se milestone):**

```
┌─────────────────────────────────────┐
│ LOOP (se milestone):                │
│   create → validate → start →       │
│   implement → gates → commit →      │
│   push → pr → review                │
│   ↓                                 │
│   [issue completa?]                 │
│   ├─ sim → volta para context       │
│   │        (próxima issue)          │
│   └─ não → continua                 │
└─────────────────────────────────────┘
```

**Fase done — milestone completo:**

```
✓ Milestone #9 completo!
  12/12 issues fechadas
  12 PRs mergeados
  Tempo total: 3h 42min
```

---

## 3. Arquitetura proposta

### 3.1 Fase discover — detecção de modo

```javascript
// packages/cli/src/agent/phase/discover.mjs
import { getActiveMilestone } from '../../github/lib/milestones.mjs';
import { getQueue } from '../../github/check/queue.mjs';
import { setSessionPhase, getCurrentSessionId } from '../../agent/lib/phase-registry.mjs';

export default {
  name: 'agent-phase-discover',
  
  async run() {
    // Detecta milestone ativo
    const milestone = await getActiveMilestone();
    
    if (milestone) {
      const queue = await getQueue(milestone.number);
      const ready = queue.filter(i => i.ready && i.playbook_ok && !i.in_flight);
      
      return {
        mode: 'milestone',
        milestone: milestone.number,
        milestone_title: milestone.title,
        total_issues: queue.length,
        ready_issues: ready.length,
        next_issue: ready[0]?.number,
        message: `Milestone #${milestone.number} "${milestone.title}" detectado: ${ready.length}/${queue.length} issues prontas`,
        auto_invoke: {
          command: 'prismanage agent phase context',
          context: { mode: 'milestone', milestone: milestone.number }
        }
      };
    }
    
    // Fallback: modo single-issue
    return {
      mode: 'single-issue',
      message: 'Nenhum milestone ativo. Modo single-issue.',
      auto_invoke: {
        command: 'prismanage agent phase context',
        context: { mode: 'single-issue' }
      }
    };
  }
};
```

### 3.2 Fase context — contexto do modo

```javascript
// packages/cli/src/agent/phase/context.mjs
import { getActiveMilestone } from '../../github/lib/milestones.mjs';
import { getQueue } from '../../github/check/queue.mjs';
import { getSession, getCurrentSessionId } from '../../agent/lib/phase-registry.mjs';

export default {
  name: 'agent-phase-context',
  
  async run() {
    const sessionId = getCurrentSessionId();
    const session = getSession(sessionId);
    const mode = session.metadata?.mode || 'single-issue';
    
    if (mode === 'milestone') {
      const milestone = await getActiveMilestone();
      const queue = await getQueue(milestone.number);
      const closed = queue.filter(i => i.state === 'closed');
      const next = queue.find(i => i.ready && i.playbook_ok && !i.in_flight);
      
      const progress = `${closed.length}/${queue.length}`;
      const pct = Math.round((closed.length / queue.length) * 100);
      const bar = '█'.repeat(Math.round(pct / 8.33)) + '░'.repeat(12 - Math.round(pct / 8.33));
      
      return {
        mode: 'milestone',
        milestone: milestone.number,
        progress: `${progress} issues fechadas (${pct}%)`,
        progressBar: bar,
        next_issue: next?.number,
        next_title: next?.title,
        blockers: queue.filter(i => !i.ready).length,
        message: `Próxima: #${next.number} "${next.title}"`
      };
    }
    
    if (mode === 'single-issue') {
      // fluxo atual
      const issueId = session.metadata?.issueId;
      return {
        mode: 'single-issue',
        issueId: issueId,
        message: `Issue #${issueId}`
      };
    }
  }
};
```

### 3.3 Fase review — loop para próxima issue

```javascript
// packages/cli/src/agent/phase/review.mjs
import { setSessionPhase, getCurrentSessionId, getSession, setSessionMeta } from '../../agent/lib/phase-registry.mjs';
import { getQueue } from '../../github/check/queue.mjs';

export default {
  name: 'agent-phase-review',
  
  async run() {
    // ... lógica de review (atual) ...
    
    // Após review completar (issue mergeada):
    const sessionId = getCurrentSessionId();
    const session = getSession(sessionId);
    const mode = session.metadata?.mode || 'single-issue';
    
    if (mode === 'milestone') {
      const milestone = session.metadata?.milestone;
      const queue = await getQueue(milestone);
      const next = queue.find(i => i.ready && i.playbook_ok && !i.in_flight);
      
      if (next) {
        // Loop: volta para fase context e repete para próxima issue
        setSessionMeta(sessionId, { 
          current_issue: next.number,
          current_title: next.title 
        });
        
        return {
          ok: true,
          message: `Issue #${session.metadata?.current_issue} finalizada. Próxima: #${next.number} "${next.title}"`,
          auto_advance: {
            phase: 'context', // volta ao início do loop
            next_issue: next.number
          }
        };
      } else {
        // Milestone completo
        return {
          ok: true,
          message: `Milestone #${milestone} completo! Todas issues fechadas.`,
          mode_complete: true,
          auto_advance: {
            phase: 'done'
          }
        };
      }
    }
    
    // Modo single-issue: avança para done
    return {
      ok: true,
      auto_advance: { phase: 'done' }
    };
  }
};
```

### 3.4 Comando novo: `agent phase milestone-run`

```javascript
// packages/cli/src/agent/phase/milestone-run.mjs
import { getActiveMilestone } from '../../github/lib/milestones.mjs';
import { getQueue } from '../../github/check/queue.mjs';
import { setSessionPhase, getCurrentSessionId, setSessionMeta } from '../../agent/lib/phase-registry.mjs';

export default {
  name: 'agent-phase-milestone-run',
  description: 'Roda loop de fases para todas issues do milestone',
  
  flags: {
    parallel: { type: 'number', description: 'Número de issues em paralelo (default: 1)' },
    milestone: { type: 'number', description: 'Milestone específico (default: ativo)' }
  },
  
  async run(args) {
    const milestone = args.milestone 
      ? await getMilestone(args.milestone)
      : await getActiveMilestone();
    
    if (!milestone) {
      return {
        ok: false,
        message: 'Nenhum milestone ativo',
        fix_hint: 'Use --milestone <N> ou crie milestone com `github sync milestone`'
      };
    }
    
    const queue = await getQueue(milestone.number);
    const ready = queue.filter(i => i.ready && i.playbook_ok && !i.in_flight);
    
    if (ready.length === 0) {
      return {
        ok: false,
        message: `Nenhuma issue READY no milestone #${milestone.number}`,
        fix_hint: 'Complete playbook das issues bloqueadas ou aguarde dependências'
      };
    }
    
    // Configura sessão para modo milestone
    const sessionId = getCurrentSessionId();
    setSessionMeta(sessionId, {
      mode: 'milestone',
      milestone: milestone.number,
      parallel: args.parallel || 1
    });
    
    // Avança para fase context (inicia loop)
    setSessionPhase(sessionId, 'context');
    
    return {
      ok: true,
      message: `Milestone #${milestone.number} "${milestone.title}" iniciado`,
      details: [
        `Total issues: ${queue.length}`,
        `Issues prontas: ${ready.length}`,
        `Paralelismo: ${args.parallel || 1}`,
        `Próxima: #${ready[0].number} "${ready[0].title}"`
      ],
      auto_advance: {
        phase: 'context',
        mode: 'milestone'
      }
    };
  }
};
```

---

## 4. Integração com automações A1-A12 (proposta01)

### 4.1 Automações que se aplicam ao modo milestone

| Automação | Como funciona no modo milestone |
|---|---|
| **A1 (transições automáticas)** | Após completar issue, avança para próxima automaticamente |
| **A3 (orquestração de subagentes)** | Sistema invoca implementor/reviewer para cada issue |
| **A4 (gates automáticos)** | Antes de avançar fase, roda gates da issue atual |
| **A7 (paralelismo automático)** | Detecta issues independentes e cria worktrees paralelas |
| **A10 (composição de comandos)** | `phase milestone-run` executa loop completo |

### 4.2 Fluxo com automações

```bash
prismanage agent phase milestone-run --parallel 2

# Sistema:
# 1. Carrega milestone ativo
# 2. Detecta issues independentes (grafo de dependências)
# 3. Para cada grupo de issues independentes (em paralelo):
#    - Cria worktree isolada
#    - Fase context → start → implement → gates → commit → push → pr → review
# 4. Ao completar issue, avança para próxima
# 5. Quando todas fechadas: milestone completo
```

### 4.3 Paralelismo automático (A7)

```javascript
// packages/cli/src/agent/lib/parallel-orchestrator.mjs
import { getQueue } from '../../github/check/queue.mjs';
import { detectIndependentGroups } from '../../github/lib/dependencies.mjs';

/**
 * Detecta grupos de issues que podem rodar em paralelo.
 * @param {Array} queue - fila de issues do milestone
 * @returns {Array<Array>} - grupos de issues independentes
 */
export function detectIndependentGroups(queue) {
  const ready = queue.filter(i => i.ready && i.playbook_ok);
  
  // Constrói grafo de dependências
  const graph = buildDependencyGraph(ready);
  
  // Detecta componentes conectados (grupos independentes)
  const groups = findConnectedComponents(graph);
  
  return groups;
}

// Exemplo:
// queue: [#436, #437 (depende de #436), #438, #439 (depende de #438)]
// groups: [[#436, #437], [#438, #439]]
// paralelo: roda [#436, #437] e [#438, #439] em paralelo
```

---

## 5. Plano de implementação

### Wave 1 — Modo single-issue vs milestone (2h)

**TG-01 — Fase discover com detecção de modo** (1h)
- [ ] Adicionar detecção de milestone ativo em `discover.mjs`
- [ ] Retornar `mode: 'milestone' | 'single-issue'`
- [ ] Se milestone: mostrar fila e próxima issue
- [ ] Validar: `agent phase discover` detecta modo correto

**TG-02 — Fase context com contexto do modo** (1h)
- [ ] Adicionar contexto de milestone em `context.mjs`
- [ ] Mostrar progresso do milestone (X/Y issues fechadas)
- [ ] Mostrar próxima issue READY
- [ ] Validar: `agent phase context` mostra contexto correto por modo

### Wave 2 — Loop de fases (2h)

**TG-03 — Fase review com loop** (1h)
- [ ] Após review completar, verificar modo
- [ ] Se milestone: verificar se há próxima issue
- [ ] Se há próxima: voltar para fase context
- [ ] Se não há: avançar para fase done
- [ ] Validar: loop funciona para 2-3 issues sequenciais

**TG-04 — Comando `agent phase milestone-run`** (1h)
- [ ] Criar comando novo
- [ ] Configurar sessão para modo milestone
- [ ] Iniciar loop na fase context
- [ ] Validar: `agent phase milestone-run` inicia loop

### Wave 3 — Paralelismo (2h)

**TG-05 — Detecção de issues independentes** (1h)
- [ ] Criar `lib/parallel-orchestrator.mjs`
- [ ] Implementar `detectIndependentGroups()`
- [ ] Integrar com `check queue` (mostrar grupos)
- [ ] Validar: detecta grupos corretamente

**TG-06 — Execução paralela** (1h)
- [ ] Adicionar flag `--parallel N` em `milestone-run`
- [ ] Criar worktrees paralelas para grupo independente
- [ ] Rodar loop de fases em paralelo
- [ ] Validar: 2 issues independentes rodam em paralelo

### Wave 4 — Integração com automações A1-A12 (1h)

**TG-07 — Integração com A1 (transições automáticas)** (30min)
- [ ] Após completar issue, avançar automaticamente para próxima
- [ ] Integrar com `auto-phase-transition.mjs` (proposta01)
- [ ] Validar: transição automática funciona

**TG-08 — Integração com A3 (orquestração de subagentes)** (30min)
- [ ] Sistema invoca implementor/reviewer automaticamente
- [ ] Integrar com `auto-invoke-agent.mjs` (proposta01)
- [ ] Validar: subagentes invocados corretamente

---

## 6. Decisões pendentes (precisa humano)

1. **Modo milestone é opt-in ou automático?**
   - Opção A: humano escolhe na fase discover ("issue" ou "milestone")
   - Opção B: sistema detecta milestone ativo e sugere automaticamente
   - **Recomendação:** Opção B (automático) — menos cliques, mais intuitivo

2. **Paralelismo:** issues independentes rodam em paralelo ou sempre sequencial?
   - Opção A: sempre sequencial (mais simples, menos risco)
   - Opção B: paralelo automático (mais rápido, mais complexo)
   - **Recomendação:** Opção A (sequencial) por padrão, flag `--parallel N` para paralelo

3. **Loop automático:** após completar issue, avança para próxima automaticamente ou humano confirma?
   - Opção A: automático (mais rápido)
   - Opção B: humano confirma (mais controle)
   - **Recomendação:** Opção A (automático) — se humano quer controlar, usa modo single-issue

4. **Comando novo:** criar `agent phase milestone-run` ou integrar em `agent phase next`?
   - Opção A: comando novo (`agent phase milestone-run`)
   - Opção B: integrar em `agent phase next` (detecta modo automaticamente)
   - **Recomendação:** Opção A (comando novo) — mais explícito, menos mágica

5. **Integração com A1-A12:** quais automações aplicar ao modo milestone?
   - A1 (transições automáticas): ✅ aplicar
   - A3 (orquestração de subagentes): ✅ aplicar
   - A7 (paralelismo automático): ⚠️ opt-in (flag `--parallel`)
   - A10 (composição de comandos): ✅ aplicar
   - **Recomendação:** A1 + A3 + A10 automáticas, A7 opt-in

6. **Ordem de waves:** Wave 1 → 2 → 3 → 4 sequencial, ou agrupar?
   - Opção A: sequencial (mais seguro)
   - Opção B: Wave 1+2 juntas, Wave 3+4 juntas (mais rápido)
   - **Recomendação:** Opção A (sequencial) — cada wave é testável independentemente

---

## 7. Riscos e mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|
| Loop infinito (issue não completa) | Baixa | Alto | Timeout: se issue ficou >2h em fase, para e avisa |
| Paralelismo causa conflito de worktree | Média | Alto | Worktrees isoladas (já garantido pelo prismanage) |
| Milestone tem issue bloqueada indefinidamente | Média | Médio | Detectar: se issue bloqueada >24h, sugere pular ou re-especificar |
| Sistema avança para próxima issue sem humano perceber | Baixa | Médio | Notificação: "Issue #436 completa. Avançando para #437" |
| Paralelismo consome muitos recursos (CPU/memória) | Baixa | Baixo | Limitar: `--parallel N` com max 3 (configurável) |

---

## 8. UX mockups — exemplos de mensagens

### 8.1 Fase discover — milestone detectado

```
🎯 Milestone #9 "Phase-aware hooks" detectado
   12 issues totais · 8 fechadas · 3 prontas · 1 bloqueada
   Próxima: #436 "Criar phase-context.mjs" (READY)
   
   Modo: milestone (loop de fases para cada issue)
   Comando: `prismanage agent phase milestone-run`
```

### 8.2 Fase context — contexto do milestone

```
🎯 Milestone #9 "Phase-aware hooks"
   ████████░░░░ 8/12 issues fechadas (67%)
   
   Próxima: #436 "Criar phase-context.mjs"
   Branch: refactor/issue-436
   Status: READY
   
   Bloqueadas:
   - #437 "Modificar session-rehydrate.mjs" (depende de #436)
   - #438 "Modificar dirty-tree.mjs" (depende de #436)
```

### 8.3 Fase review — issue completa, avançando para próxima

```
✓ Issue #436 "Criar phase-context.mjs" finalizada
  PR #456 mergeado · gates passaram · review aprovou
  
  🎯 Avançando para próxima issue do milestone...
  Próxima: #437 "Modificar session-rehydrate.mjs"
  Criando worktree: worktrees/issue-437
```

### 8.4 Fase done — milestone completo

```
✓ Milestone #9 "Phase-aware hooks" completo!
  
  12/12 issues fechadas
  12 PRs mergeados
  Tempo total: 3h 42min
  
  Issues:
  - #436 "Criar phase-context.mjs" ✓
  - #437 "Modificar session-rehydrate.mjs" ✓
  - #438 "Modificar dirty-tree.mjs" ✓
  ... (12 issues)
  
  Próximo: nenhum milestone pendente
```

### 8.5 Paralelismo — 2 issues em paralelo

```
🎯 Milestone #9 "Phase-aware hooks"
   Rodando 2 issues em paralelo:
   
   [1/2] #436 "Criar phase-context.mjs"
         worktree: worktrees/issue-436
         fase: implement (6/11)
   
   [2/2] #438 "Modificar dirty-tree.mjs"
         worktree: worktrees/issue-438
         fase: implement (6/11)
   
   Aguardando: #437 (depende de #436), #439 (depende de #438)
```

---

## 9. Métricas de sucesso

| Métrica | Como medir | Meta |
|---|---|---|
| **Tempo para completar milestone** | Tempo entre `milestone-run` e `done` | < soma temporal de todas issues (paralelismo ajuda) |
| **Taxa de sucesso** | % de milestones completados sem intervenção humana | > 80% |
| **Paralelismo efetivo** | % de issues rodando em paralelo (quando `--parallel > 1`) | > 50% (depende do grafo de dependências) |
| **Satisfação humana** | Feedback humano (1-5) após usar modo milestone | ≥ 4/5 |

---

## 10. Relacionados

- Proposta 01: `docs/melhorias/fases.proposta01.md` (hooks phase-aware + automações A1-A12)
- Spec canônica: `docs/especificacoes/registry-phases/` (PRD, EARS, tasks, decisions)
- Phase-registry: `packages/cli/src/agent/lib/phase-registry.mjs`
- Queue (fila de issues): `packages/cli/src/github/check/queue.mjs`
- Milestones: `packages/cli/src/github/lib/milestones.mjs`

---

**Próximo passo:** humano revisa §6 (decisões pendentes) → aprova proposta → orquestrador cria worktree isolada (`prismanage agent sync start milestone-fases-f1`) → inicia Wave 1 (TG-01 + TG-02).

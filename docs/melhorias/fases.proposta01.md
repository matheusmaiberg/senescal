# Proposta 01 — Integração hooks ↔ agent phases

**Status:** proposta · rascunho v2 para revisão humana
**Data:** 2026-08-06
**Autor:** orquestrador (Matheus + Claude)
**Dependência upstream:** spec `registry-phases` (Fases 1-4 já entregues no PR #442)
**Escopo:** `.claude/hooks/rules/*.mjs` + `packages/cli/src/agent/lib/`

---

## 1. Contexto

O PR #442 entregou as **Fases 1-4** da spec `registry-phases`:

| Entrega | Arquivos | Status |
|---|---|---|
| Schema do registry | `.prismanage/registry/{sessions,worktrees,agents,milestones}.json` | ✅ |
| Plugins de fase | `packages/cli/src/agent/phase/*.mjs` (13 plugins) | ✅ |
| Phase-registry | `packages/cli/src/agent/lib/phase-registry.mjs` (fonte de verdade) | ✅ |
| Registry-helper | `packages/cli/src/agent/lib/registry-helper.mjs` (interface para hooks) | ✅ |
| Usage-logger | `packages/cli/src/agent/lib/usage-logger.mjs` (comandos legacy) | ✅ |

**O que falta (Fase 5 da spec):** as rules em `.claude/hooks/rules/` ainda **não leem o registry**. Os hooks continuam emitindo mensagens genéricas, perdendo a oportunidade de dar dicas contextuais baseadas na fase atual da sessão.

---

## 2. Análise profunda — o que temos vs o que falta

### 2.1 API disponível (phase-registry.mjs)

O `phase-registry.mjs` já expõe tudo que hooks precisam:

```javascript
// Leitura
getCurrentSessionId()                    // path normalizado do cwd
getSessionPhase(sessionId)               // 'discover' | 'context' | ... | 'review'
listSessions()                           // Session[] — todas as sessões
PHASES                                   // ['discover', 'context', ..., 'review'] (11 fases)
suggestNextCommand(phase)                // mapeia fase → próximo comando
getNextPhase(phase)                      // fase seguinte
getPrevPhase(phase)                      // fase anterior
isValidPhase(phase)                      // validação

// Escrita
setSessionPhase(sessionId, phase, meta)  // atualiza fase + updatedAt
```

### 2.2 Registry-helper.mjs (interface para hooks)

Helper já criado, mas com API genérica:

```javascript
getCurrentPhase()           // string | null
getCurrentSessionType()     // 'issue' | 'docs' | 'chore' | null
getContextualMessage()      // string genérica: "Você está na fase X. Próximo: Y"
```

**Gap:** `getContextualMessage()` retorna string formatada — hooks não podem customizar. Deveria retornar **objeto estruturado** para cada rule formatar como quiser.

### 2.3 Mapeamento regra-a-regra (estado atual vs phase-aware)

| Rule | Evento | Priority | O que faz hoje | Gap phase-aware |
|---|---|---|---|---|
| `persona-guard` | PreToolUse | 200 | Bloqueia comandos sensíveis por persona | Não menciona fase esperada |
| `issue-state-check` | PreToolUse | 160 | Verifica se issue está OPEN | Poderia mostrar fase da sessão |
| `prismanage-lock` | PreToolUse | 100 | Trava 5 verbos git/gh crus | Não sugere equivalente phase-aware |
| `dirty-tree` | PreToolUse | 80 | Bloqueia sync em árvore suja | Não diferencia fase implement (esperado sujo) vs commit (precisa limpo) |
| `protected-branch` | PreToolUse | 70 | Bloqueia início em branch protegida | Não menciona fase atual |
| `clear-hint` | PostToolUse | 50 | Sugere `/clear` após `sync done` | Não sugere `agent phase next` |
| `phase-context` | — | — | **NÃO EXISTE** | Nova rule para injetar contexto de fase |
| `session-rehydrate` | SessionStart | 30 | Re-injeta estado após `/clear` | Não mostra fase atual |
| `session-identity` | SessionStart | 20 | Registra persona + inbox | Não mostra progresso de fase |
| `session-cleanup` | SessionEnd | 10 | Limpa registro de sessão | Poderia logar fase final |
| `gh-scopes` | SessionStart | 10 | Avisa scopes faltando | OK (não precisa de fase) |

### 2.4 Inconsistências encontradas

**1. `done` no JSDoc vs PHASES array:**

```javascript
// phase-registry.mjs linha 26 — JSDoc da Session:
@property {'discover'|...|'review'|'done'} phase  // ← inclui 'done'

// phase-registry.mjs linha 124 — PHASES array:
export const PHASES = ['discover', ..., 'review']; // ← 11 fases, SEM 'done'
```

**Decisão da spec (D-05):** "done" NÃO é fase — é estado final. Mas o JSDoc ainda lista 'done'. Precisamos:
- Corrigir JSDoc para remover 'done'
- OU documentar que 'done' é fase especial (estado final)

**2. `suggestNextCommand` tem entradas inconsistentes:**

```javascript
const suggestions = {
  implement: 'implementador codifica (subagente)',  // ← não é comando CLI
  pr: 'pr-reviewer revisa diff',                    // ← não é comando CLI
  // vs:
  gates: 'git add <arquivos> && git commit -m "..."', // ← é comando cru
  commit: 'prismanage github sync push',              // ← é comando prismanage
};
```

**Gap:** mistura comandos CLI, descrições de ação, e comandos crus. Precisamos padronizar para `{command, description}`.

---

## 3. Melhorias propostas (7, priorizadas)

### M1 — Phase-progress bar (SessionStart, PostToolUse)

**O quê:** mostrar progresso visual da fase atual:

```
🎯 Fase 7/11: gates (issue #436) | ██████░░░░░ | 64%
   Próximo: `git add <arquivos> && git commit -m "..."`
```

**Onde:** nova rule `phase-context.mjs` (SessionStart + PostToolUse).

**Como:**

```javascript
function formatProgress(phase) {
  const idx = PHASES.indexOf(phase);
  const total = PHASES.length;
  const pct = Math.round(((idx + 1) / total) * 100);
  const filled = Math.round((idx + 1) / total * 12);
  const bar = '█'.repeat(filled) + '░'.repeat(12 - filled);
  return `Fase ${idx + 1}/${total}: ${phase} | ${bar} | ${pct}%`;
}
```

**Valor:** agente vê progresso visual, sabe quanto falta.

### M2 — Phase-transition detection (PostToolUse)

**O quê:** detectar quando comando avança fase e parabenizar:

```
✓ Fase avançou: implement → gates (1.2s)
  Próximo: `git add <arquivos> && git commit -m "..."`
```

**Onde:** `phase-context.mjs` em PostToolUse, comparando fase antes/depois do comando.

**Como:**

```javascript
// Antes de executar o comando (PreToolUse):
const phaseBefore = getCurrentPhase();

// Depois de executar (PostToolUse):
const phaseAfter = getCurrentPhase();
if (phaseBefore && phaseAfter && phaseBefore !== phaseAfter) {
  return hint(`✓ Fase avançou: ${phaseBefore} → ${phaseAfter}`);
}
```

**Gap:** PreToolUse e PostToolUse são processos separados — não compartilham estado. Precisamos persistir `phaseBefore` em arquivo temporário ou usar `updatedAt` do registry (se mudou nos últimos 5s, houve transição).

**Solução:** comparar `updatedAt` do registry com timestamp do PostToolUse. Se `updatedAt` é recente (<5s), houve transição.

### M3 — Phase-specific deny messages

**O quê:** denies mencionam fase atual + dica específica:

**Exemplo 1 — dirty-tree em fase commit:**

```
✗ prismanage: 'git pull' no working dir PRINCIPAL com árvore suja pode gerar conflito.
  🎯 Você está em fase: commit (8/11)
  💡 Dica: stage arquivos e commit primeiro, depois faça pull.
     Comando: `git add <arquivos> && git commit -m "..."`
```

**Exemplo 2 — protected-branch em fase implement:**

```
✗ prismanage: iniciar trabalho (commit) no working dir PRINCIPAL com branch protegida.
  🎯 Você está em fase: implement (6/11)
  💡 Dica: use worktree isolada para implementar.
     Comando: `prismanage agent sync start <issue>`
```

**Exemplo 3 — prismanage-lock em fase push:**

```
✗ Fluxo travado no prismanage: comando cru 'git push' detectado.
  🎯 Você está em fase: push (9/11)
  💡 Dica: use equivalente phase-aware.
     Comando: `prismanage agent phase push`
```

**Onde:** `dirty-tree.mjs`, `protected-branch.mjs`, `prismanage-lock.mjs`, `persona-guard.mjs`.

**Como:** função helper `getPhaseHint()` que retorna `{phase, progress, next, hint}` formatado.

### M4 — Phase-staleness check (SessionStart)

**O quê:** detectar se sessão está na mesma fase há muito tempo (>4h) e sugerir re-orientação:

```
⚠️ Você está na fase 'implement' há 5.2 horas.
   Isso pode indicar:
   - Implementação travou (verificar gates)
   - Esqueceu de avançar fase (use `prismanage agent phase next`)
   - Está trabalhando em outra coisa (use `prismanage agent phase current`)
```

**Onde:** `session-rehydrate.mjs` ou `phase-context.mjs` em SessionStart.

**Como:**

```javascript
const session = data.sessions[sessionId];
const hoursInPhase = (Date.now() - new Date(session.updatedAt)) / (1000 * 60 * 60);
if (hoursInPhase > 4) {
  return hint(`⚠️ Você está na fase '${session.phase}' há ${hoursInPhase.toFixed(1)} horas.`);
}
```

**Valor:** ajuda agente a perceber que está travado ou esqueceu de avançar.

### M5 — Cross-session phase radar (SessionStart)

**O quê:** mostrar fases de todas as sessões ativas (radar de colisão phase-aware):

```
📡 Radar de fases (3 sessões ativas):
  • c:/users/.../worktrees/agent-xyz — fase: review (10/11) — PR #456
  • c:/users/.../worktrees/agent-abc — fase: implement (6/11) — issue #437
  • c:/users/.../prismanage.ai (você) — fase: gates (7/11) — issue #436
```

**Onde:** `session-rehydrate.mjs` em SessionStart.

**Como:**

```javascript
const sessions = listSessions();
const radar = sessions.map(s => {
  const idx = PHASES.indexOf(s.phase);
  return `  • ${s.id} — fase: ${s.phase} (${idx + 1}/11) — issue #${s.metadata?.issueId || '?'}`;
}).join('\n');
```

**Valor:** agente vê o que outras sessões estão fazendo, evita colisão.

### M6 — Phase-aware clear-hint

**O quê:** após `sync done`, sugerir `agent phase next` em vez de só `/clear`:

**Hoje:**

```
FRONTEIRA DE CONTEXTO: uma issue foi mergeada com sucesso.
Se o próximo passo é uma NOVA issue, considere sugerir /clear.
```

**Phase-aware:**

```
✓ Ciclo concluído (review → done).
  Próximo: `prismanage agent phase discover` (nova issue) ou `/clear` (reset contexto).
```

**Onde:** `clear-hint.mjs` em PostToolUse.

**Como:**

```javascript
const phase = getCurrentPhase();
if (phase === 'review') {
  const next = suggestNextCommand('review'); // 'prismanage github sync done'
  return hint(`✓ Ciclo concluído. Próximo: \`${next}\` ou \`/clear\`.`);
}
```

### M7 — Helper estruturado (retornar objeto, não string)

**O quê:** `registry-helper.mjs` retorna objeto estruturado, não string formatada:

**Hoje:**

```javascript
getContextualMessage() // "Você está na fase gates. Próximo: ..."
```

**Phase-aware:**

```javascript
getPhaseContext() {
  return {
    phase: 'gates',
    phaseIndex: 6,
    totalPhases: 11,
    progress: '64%',
    type: 'issue',
    issueId: 436,
    nextCommand: 'git add <arquivos> && git commit -m "..."',
    hoursInPhase: 0.5,
    updatedAt: '2026-08-06T09:29:32.788Z',
  };
}
```

**Valor:** cada rule formata como quiser (progress bar, mensagem curta, detalhada, etc.).

---

## 4. Outras camadas de melhoria (além de hooks)

Você perguntou: "Em camadas temos Hooks, Prompts, Workflow, Comando. O que mais temos?"

**Resposta:** existem **11 camadas** disponíveis no ecossistema Claude Code + prismanage para tornar o sistema phase-aware. Hooks são só uma delas. Vou mapear todas e propor melhorias em cada uma.

### 4.1 Mapa completo de camadas

| # | Camada | Onde vive | O que faz | Phase-aware hoje? | Melhoria proposta |
|---|---|---|---|---|---|
| 1 | **Hooks** | `.claude/hooks/rules/*.mjs` | Bloqueia/injeta contexto em eventos de sessão | ❌ Não | Seção 3 (M1-M7) |
| 2 | **CLAUDE.md** | `.claude/claude.md` | Contexto global do projeto (lido em toda sessão) | ❌ Não | M8: injetar fase atual no início |
| 3 | **Commands** | `.claude/commands/*.md` | Comandos slash (`/prismanage`) | ❌ Não | M9: `/phase` command |
| 4 | **Skills** | `.claude/skills/*.md` | Skills carregáveis (prismanage, prismanage-guard) | ❌ Não | M10: skill phase-aware |
| 5 | **Agents** | `.claude/agents/*.md` | Definições de subagentes (6 agents) | ❌ Não | M11: agents leem fase |
| 6 | **Instructions** | `.claude/instructions/**/*.md` | Instruções para workflows (classify/, implement/, plan/, review/) | ❌ Não | M12: instructions phase-aware |
| 7 | **Workflows** | `.claude/workflows/*.mjs` | 14 workflows atômicos (execute, review, plan, etc.) | ❌ Não | M13: workflows leem fase |
| 8 | **Plugins CLI** | `packages/cli/src/**/*.mjs` | Plugins prismanage com `when: ['manual']` | ✅ Parcialmente (plugins de fase já existem) | M14: plugins legados com `--legacy` |
| 9 | **Git hooks** | `prismanage/hooks/` ou `.git/hooks/` | pre-commit, pre-push, post-commit | ❌ Não | M15: git hooks phase-aware |
| 10 | **Settings** | `.claude/settings.json` | Permissões, env vars, hooks | ❌ Não | M16: env vars phase-aware |
| 11 | **Memory** | `.claude/projects/*/memory/*.md` | Memória persistente entre sessões | ❌ Não | M17: memory phase-aware |

### 4.2 Melhorias propostas por camada (M8-M17)

#### M8 — CLAUDE.md phase-aware

**O quê:** injetar fase atual no início do CLAUDE.md (ou em seção dedicada):

```markdown
## Fase atual da sessão

🎯 ██████░░░░░░ 7/11: gates (issue #436)
Próximo: `git add <arquivos> && git commit -m "..."`

> Atualizado automaticamente pelo hook `session-rehydrate` após `/clear`.
```

**Como:** hook `session-rehydrate` pode atualizar seção do CLAUDE.md com fase atual. Ou criar arquivo separado `.claude/phase-context.md` incluído no CLAUDE.md.

**Valor:** agente lê CLAUDE.md no início de toda sessão e vê fase atual.

**Alternativa:** não modificar CLAUDE.md (é versionado), criar `.claude/phase-context.md` (gitignored) e injetar no SessionStart.

#### M9 — Command `/phase`

**O quê:** criar comando slash `/phase` que mostra fase atual + próximo comando:

```markdown
<!-- .claude/commands/phase.md -->
---
description: Mostra fase atual da sessão e sugere próximo comando
---

Rode `prismanage agent phase current` e mostre o resultado formatado com progress bar.
```

**Valor:** agente pode invocar `/phase` a qualquer momento para verificar estado.

#### M10 — Skill phase-aware

**O quê:** criar skill `phase-aware` que agentes podem carregar para entender fases:

```markdown
<!-- .claude/skills/phase-aware.md -->
---
name: phase-aware
description: Entende o sistema de fases do prismanage e sabe como avançar entre fases.
---

## Fases do prismanage

O prismanage tem 11 fases: discover → context → create → validate → start → implement → gates → commit → push → pr → review.

### Como verificar fase atual

```bash
prismanage agent phase current
```

### Como avançar para próxima fase

```bash
prismanage agent phase next
```

### Como avançar para fase específica

```bash
prismanage agent phase <fase>
```

### Progress bar

Use `registry-helper.mjs` para obter contexto estruturado:

```javascript
import { getPhaseContext } from '../src/agent/lib/registry-helper.mjs';
const ctx = getPhaseContext();
console.log(`🎯 ${ctx.progressBar} ${ctx.phaseIndex + 1}/${ctx.totalPhases}: ${ctx.phase}`);
```
```

**Valor:** agentes carregam skill e entendem como navegar entre fases.

#### M11 — Agents leem fase

**O quê:** cada agent definition (.claude/agents/*.md) mencionar fase esperada:

```markdown
<!-- .claude/agents/github-implementor.md -->
---
name: github-implementor
description: Subagente que implementa uma issue...
expected_phase: implement
---

## Fase esperada

Este agente roda na fase `implement` (6/11). Se você está em outra fase, avance com `prismanage agent phase implement` antes de delegar.
```

**Valor:** orquestrador sabe em qual fase cada agente deve ser invocado.

#### M12 — Instructions phase-aware

**O quê:** instruções em `.claude/instructions/` mencionam fase esperada:

```markdown
<!-- .claude/instructions/implement/executor.md -->
---
expected_phase: implement
---

## Fase esperada

Esta instrução é para a fase `implement`. Execute apenas quando a sessão estiver nesta fase.
```

**Valor:** workflows sabem qual instrução carregar baseado na fase.

#### M13 — Workflows leem fase

**O quê:** workflows atômicos (.claude/workflows/atomic/*.mjs) verificam fase antes de executar:

```javascript
// .claude/workflows/atomic/execute.mjs
import { getPhaseContext } from '../../src/agent/lib/registry-helper.mjs';

export default {
  async run() {
    const ctx = getPhaseContext();
    if (ctx.phase !== 'implement') {
      return {
        ok: false,
        message: `Workflow execute requer fase implement, mas sessão está em ${ctx.phase}`,
      };
    }
    // ... executar workflow
  }
};
```

**Valor:** workflows só rodam na fase correta, evitam execução fora de ordem.

#### M14 — Plugins legados com `--legacy`

**O quê:** comandos antigos (ex.: `agent sync start`) marados com flag `--legacy` e logados em `usage.log`:

```javascript
// packages/cli/src/agent/sync/start.mjs
export default {
  name: 'agent-sync-start',
  when: ['manual'],
  flags: {
    legacy: { type: 'boolean', description: 'Marca comando como legacy (uso logado em usage.log)' }
  },
  async run(args) {
    if (args.legacy) {
      logLegacyUsage('agent sync start', args);
    }
    // ... lógica do comando
  }
};
```

**Valor:** coleta dados de uso para decidir deprecação (estratégia "stale" da spec).

#### M15 — Git hooks phase-aware

**O quê:** git hooks (pre-commit, pre-push) verificam fase antes de executar:

```bash
#!/bin/bash
# prismanage/hooks/pre-commit
PHASE=$(prismanage agent phase current --json | jq -r '.phase')
if [ "$PHASE" != "commit" ] && [ "$PHASE" != "gates" ]; then
  echo "⚠️ Você está em fase $PHASE. Commit fora da fase commit pode indicar erro."
  echo "   Avance para fase commit: prismanage agent phase commit"
  read -p "Continuar mesmo assim? [y/N] " -n 1 -r
  if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    exit 1
  fi
fi
```

**Valor:** git hooks alertam se commit está fora da fase esperada.

#### M16 — Env vars phase-aware

**O quê:** settings.json define env vars baseadas em fase:

```json
{
  "env": {
    "PRISMANAGE_PHASE": "${phase}",
    "PRISMANAGE_NEXT_COMMAND": "${nextCommand}"
  }
}
```

**Valor:** scripts externos podem ler fase via env var.

**Limitação:** Claude Code não suporta interpolação dinâmica de env vars baseado em estado runtime. Alternativa: hook injeta env var em SessionStart.

#### M17 — Memory phase-aware

**O quê:** arquivos de memória (.claude/projects/*/memory/*.md) mencionam fase:

```markdown
<!-- .claude/projects/.../memory/current-phase.md -->
---
phase: gates
issueId: 436
updatedAt: 2026-08-06T09:29:32.788Z
---

# Fase atual

🎯 ██████░░░░░░ 7/11: gates (issue #436)
Próximo: `git add <arquivos> && git commit -m "..."`
```

**Valor:** memória persistente entre sessões, agente lê ao iniciar.

**Como:** hook `session-rehydrate` atualiza arquivo de memória com fase atual.

### 4.3 Priorização de M8-M17

| Melhoria | Custo (horas) | Valor (1-5) | Prioridade |
|---|---|---|---|
| M8 (CLAUDE.md phase-aware) | 0.5h | 3 | P2 |
| M9 (Command `/phase`) | 0.25h | 4 | P1 |
| M10 (Skill phase-aware) | 0.5h | 4 | P1 |
| M11 (Agents leem fase) | 0.5h | 3 | P2 |
| M12 (Instructions phase-aware) | 0.5h | 3 | P2 |
| M13 (Workflows leem fase) | 1h | 4 | P1 |
| M14 (Plugins legados `--legacy`) | 0.5h | 2 | P3 |
| M15 (Git hooks phase-aware) | 0.5h | 3 | P2 |
| M16 (Env vars phase-aware) | 0.25h | 2 | P3 |
| M17 (Memory phase-aware) | 0.5h | 3 | P2 |

**Recomendação:** implementar M9 + M10 + M13 (P1) após M1-M7 (P0+P1). Total: 2.25h + 1.75h = 4h.

---

## 5. Automações possíveis — o que o sistema de fases pode absorver

Você perguntou: "O que pode ser absorvido de comandos ou responsabilidade pelo fluxo, dado que tornaria além de determinístico e automatizado o que tem hoje?"

**Resposta:** o sistema de fases hoje é um **rastreador de estado** (registry diz "você está na fase X"). Pode evoluir para um **orquestrador autônomo** (sistema decide e executa o próximo passo). Abaixo mapeio 12 automações que transformam o sistema de fases de passivo para ativo.

### 5.1 Matriz de automações

| # | Automação | Como funciona hoje (manual) | Como seria com automação (determinístico) | Custo (h) | Valor (1-5) | Prioridade |
|---|---|---|---|---|---|---|
| A1 | **Transições automáticas de fase** | Humano decide quando avançar (`phase next`) | Sistema avança automaticamente quando comando anterior succeeded | 1h | 5 | P0 |
| A2 | **Pipeline de comandos** | Humano roda cada comando separadamente (`git add`, `git commit`) | Fase compõe pipeline automático (ex: `phase commit` roda `git add` + `git commit`) | 1.5h | 4 | P1 |
| A3 | **Orquestração de subagentes** | Humano decide qual subagente invocar | Fase invoca subagente correto automaticamente (ex: `phase implement` → invoca `github-implementor`) | 2h | 5 | P0 |
| A4 | **Gates automáticos** | Humano roda gates manualmente (`tsc --noEmit`, testes) | Antes de avançar fase, automaticamente roda gates. Se falhar, não avança | 1h | 5 | P0 |
| A5 | **Retry automático** | Humano decide retry em falha | Sistema retry automaticamente com backoff (1s, 5s, 30s). Se falhar 3x, para | 0.5h | 3 | P2 |
| A6 | **Rollback automático** | Humano decide voltar fase em falha | Sistema volta automaticamente para fase estável anterior (ex: `sync pr` falhou → volta para `push`) | 1h | 4 | P1 |
| A7 | **Paralelismo automático** | Humano decide criar worktrees paralelas | Sistema detecta sub-issues independentes e automaticamente cria worktrees + roda em paralelo | 2h | 4 | P1 |
| A8 | **Detecção de deadlock** | Humano percebe que ficou muito tempo em fase | Se ficou >2h em fase sem progresso, automaticamente sugere `/clear` ou rollback | 0.5h | 3 | P2 |
| A9 | **Checkpoint/restore** | Humano re-hidrata manualmente após crash | Se sessão cair, automaticamente restore para última fase estável | 1h | 4 | P1 |
| A10 | **Composição de comandos** | Humano roda múltiplos comandos para mesma fase | Fase executa composição automática (ex: `phase done` roda `sync done --dry-run` → verifica → `sync done`) | 1h | 4 | P1 |
| A11 | **Validação de pré-condições** | Humano verifica pré-condições antes de avançar | Antes de avançar fase, automaticamente valida (ex: antes de `commit`, verifica árvore limpa) | 0.5h | 4 | P1 |
| A12 | **Notificação automática** | Humano monitora progresso | Quando fase muda, automaticamente notifica (desktop notification, webhook Slack) | 0.5h | 2 | P3 |

**Total estimado:** 12.5h para implementação completa. **Recomendação:** A1 + A3 + A4 (P0) = 4h. **Mínimo viável:** A1 + A4 = 2h.

### 5.2 Detalhamento das automações P0 (críticas)

#### A1 — Transições automáticas de fase

**O quê:** sistema avança fase automaticamente quando comando anterior succeeded.

**Como funciona hoje:**
```bash
# Humano precisa decidir e executar:
prismanage agent phase implement  # avança para implement
# ... implementador codifica ...
prismanage agent phase next       # humano decide avançar para gates
```

**Como seria com automação:**
```bash
prismanage agent phase implement
# ... implementador codifica ...
# Sistema detecta que gates passaram (hook PostToolUse) e automaticamente avança:
# "Fase avançada automaticamente: implement → gates"
```

**Implementação:**
```javascript
// .claude/hooks/rules/auto-phase-transition.mjs
import { getNextPhase, setSessionPhase, getCurrentSessionId } from '../../packages/cli/src/agent/lib/phase-registry.mjs';

export default {
  meta: { id: 'auto-phase-transition', priority: 90, phase: 'all' },
  
  matches(event) {
    // Roda após cada comando bem-sucedido
    return event.hook_event_name === 'PostToolUse' && event.tool_name === 'Bash';
  },
  
  async execute(event) {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);
    const nextPhase = getNextPhase(currentPhase);
    
    // Verifica se comando anterior succeeded (exit code 0)
    if (event.tool_use_status === 'success') {
      setSessionPhase(sessionId, nextPhase);
      return hint(`Fase avançada automaticamente: ${currentPhase} → ${nextPhase}`, event);
    }
  },
};
```

**Decisão pendente:** avanço automático sempre ativo, ou opt-in via flag `--auto-advance`?

#### A3 — Orquestração de subagentes

**O quê:** fase invoca subagente correto automaticamente.

**Como funciona hoje:**
```bash
# Humano precisa decidir qual subagente invocar:
prismanage agent phase implement
# ... depois manualmente:
Agent(github-implementor, { issue_number: 436, ... })
```

**Como seria com automação:**
```bash
prismanage agent phase implement
# Sistema automaticamente invoca github-implementor com contexto correto:
# "Subagente invocado: github-implementor (issue #436, branch refactor/issue-436)"
```

**Implementação:**
```javascript
// packages/cli/src/agent/phase/implement.mjs
export default {
  name: 'agent-phase-implement',
  
  async run() {
    // ... validações ...
    
    setSessionPhase(sessionId, 'implement');
    
    // Automaticamente invoca subagente
    const agentConfig = {
      agentType: 'github-implementor',
      issue_number: session.metadata?.issueId,
      branch: `refactor/issue-${session.metadata?.issueId}`,
    };
    
    return {
      ok: true,
      message: `Fase implement iniciada. Subagente invocado automaticamente.`,
      details: [
        `Subagente: ${agentConfig.agentType}`,
        `Issue: #${agentConfig.issue_number}`,
        `Branch: ${agentConfig.branch}`,
      ],
      auto_invoke: agentConfig, // Flag para orquestrador invocar
    };
  },
};
```

**Decisão pendente:** invocar subagente automaticamente, ou só sugerir e deixar humano confirmar?

#### A4 — Gates automáticos

**O quê:** antes de avançar fase, automaticamente roda gates. Se falhar, não avança.

**Como funciona hoje:**
```bash
# Humano precisa lembrar de rodar gates:
prismanage agent phase gates
tsc --noEmit  # manual
pnpm test     # manual
prisma validate  # manual
```

**Como seria com automação:**
```bash
prismanage agent phase gates
# Sistema automaticamente roda gates definidos na issue:
# "Rodando gates: tsc --noEmit ... ok. pnpm test ... ok. prisma validate ... ok."
# "Fase avançada: gates → commit"
```

**Implementação:**
```javascript
// packages/cli/src/agent/phase/gates.mjs
export default {
  name: 'agent-phase-gates',
  
  async run() {
    const session = getCurrentSession();
    const issueId = session.metadata?.issueId;
    
    // Lê gates da issue
    const gates = await getIssueGates(issueId); // ["tsc --noEmit", "pnpm test", "prisma validate"]
    
    // Roda cada gate
    for (const gate of gates) {
      const result = execSync(gate, { stdio: 'pipe' });
      if (result.status !== 0) {
        return {
          ok: false,
          message: `Gate falhou: ${gate}`,
          details: [result.stderr.toString()],
          fix_hint: `Corrija o erro e rode \`prismanage agent phase gates\` novamente`,
        };
      }
    }
    
    // Todos gates passaram, avança fase
    setSessionPhase(sessionId, 'commit');
    
    return {
      ok: true,
      message: `Todos gates passaram. Fase avançada: gates → commit`,
    };
  },
};
```

**Decisão pendente:** gates definidos na issue (playbook) ou hardcoded por tipo de fase?

### 5.3 Detalhamento das automações P1 (importantes)

#### A2 — Pipeline de comandos

**O quê:** fase compõe pipeline automático de comandos.

**Exemplo:**
```bash
prismanage agent phase commit
# Sistema automaticamente executa:
# 1. git add <arquivos modificados>
# 2. git commit -m "tipo(escopo): descrição"
# 3. Avança para fase push
```

**Implementação:**
```javascript
// packages/cli/src/agent/phase/commit.mjs
export default {
  name: 'agent-phase-commit',
  
  async run() {
    // 1. Detecta arquivos modificados
    const files = execSync('git status --porcelain', { encoding: 'utf-8' });
    const modifiedFiles = parseModifiedFiles(files);
    
    // 2. Gera mensagem de commit (conventional commit)
    const message = await generateCommitMessage(modifiedFiles);
    
    // 3. Executa pipeline
    execSync(`git add ${modifiedFiles.join(' ')}`);
    execSync(`git commit -m "${message}"`);
    
    // 4. Avança fase
    setSessionPhase(sessionId, 'push');
    
    return {
      ok: true,
      message: `Commit criado: ${message}`,
      details: [`Arquivos: ${modifiedFiles.length}`, `Fase avançada: commit → push`],
    };
  },
};
```

**Decisão pendente:** gerar mensagem de commit automaticamente (IA) ou exigir humano?

#### A6 — Rollback automático

**O quê:** sistema volta automaticamente para fase estável anterior em falha.

**Exemplo:**
```bash
prismanage github sync pr
# Falha: "PR already exists"
# Sistema automaticamente volta para fase push:
# "Rollback automático: pr → push (PR já existe)"
```

**Implementação:**
```javascript
// .claude/hooks/rules/auto-rollback.mjs
export default {
  meta: { id: 'auto-rollback', priority: 95 },
  
  matches(event) {
    return event.hook_event_name === 'PostToolUse' && 
           event.tool_name === 'Bash' && 
           event.tool_use_status === 'error';
  },
  
  async execute(event) {
    const sessionId = getCurrentSessionId();
    const currentPhase = getSessionPhase(sessionId);
    const prevPhase = getPrevPhase(currentPhase);
    
    // Volta para fase anterior
    setSessionPhase(sessionId, prevPhase);
    
    return hint(`Rollback automático: ${currentPhase} → ${prevPhase} (comando falhou)`, event);
  },
};
```

**Decisão pendente:** rollback sempre ativo, ou só para erros específicos (ex: "PR already exists")?

#### A7 — Paralelismo automático

**O quê:** sistema detecta sub-issues independentes e automaticamente cria worktrees paralelas.

**Exemplo:**
```bash
prismanage github check queue
# Sistema detecta 3 sub-issues independentes:
# "Detectadas 3 sub-issues independentes: #437, #438, #439"
# "Criando worktrees paralelas..."
# "Worktrees criadas: worktrees/issue-437, worktrees/issue-438, worktrees/issue-439"
# "Rodando em paralelo..."
```

**Implementação:**
```javascript
// packages/cli/src/github/check/queue.mjs
export default {
  name: 'github-check-queue',
  
  async run() {
    const issues = await getReadyIssues(milestone);
    const independent = detectIndependentIssues(issues); // grafo de dependências
    
    if (independent.length > 1) {
      // Cria worktrees paralelas
      for (const issue of independent) {
        execSync(`prismanage agent sync start issue-${issue.number}`);
      }
      
      return {
        ok: true,
        message: `${independent.length} worktrees criadas em paralelo`,
        details: independent.map(i => `  - worktrees/issue-${i.number}`),
      };
    }
    
    // ... lógica normal ...
  },
};
```

**Decisão pendente:** paralelismo automático sempre ativo, ou limitar a N worktrees (ex: max 3)?

#### A9 — Checkpoint/restore

**O quê:** se sessão cair, automaticamente restore para última fase estável.

**Exemplo:**
```bash
# Sessão cai (ctrl+C)
# Ao reabrir:
# "Restaurando sessão anterior..."
# "Fase restore: gates (issue #436)"
# "Último checkpoint: 2026-08-06T09:29:32.788Z"
```

**Implementação:**
```javascript
// .claude/hooks/entry-points/run.mjs (SessionStart)
export default {
  async run(event) {
    const sessionId = getCurrentSessionId();
    const session = getSession(sessionId);
    
    if (session && session.phase !== 'discover') {
      // Sessão anterior existe, restore
      return hint(`Sessão restaurada: fase ${session.phase} (issue #${session.metadata?.issueId})`, event);
    }
    
    // ... lógica normal ...
  },
};
```

**Decisão pendente:** restore automático, ou perguntar humano ("Restaurar sessão anterior? [y/N]")?

#### A10 — Composição de comandos

**O quê:** fase executa composição automática de comandos.

**Exemplo:**
```bash
prismanage agent phase done
# Sistema automaticamente executa:
# 1. sync done --dry-run
# 2. Verifica se passou
# 3. Se sim, sync done (sem --dry-run)
# 4. Avança para próxima issue (se houver)
```

**Implementação:**
```javascript
// packages/cli/src/agent/phase/done.mjs
export default {
  name: 'agent-phase-done',
  
  async run() {
    // 1. Dry-run
    const dryRun = execSync('prismanage github sync done --dry-run', { stdio: 'pipe' });
    
    if (dryRun.status !== 0) {
      return {
        ok: false,
        message: `Dry-run falhou`,
        details: [dryRun.stderr.toString()],
        fix_hint: `Corrija o erro e rode novamente`,
      };
    }
    
    // 2. Executa de verdade
    execSync('prismanage github sync done');
    
    // 3. Avança para próxima issue (se houver)
    const nextIssue = await getNextReadyIssue();
    if (nextIssue) {
      return {
        ok: true,
        message: `Issue finalizada. Próxima issue: #${nextIssue.number}`,
        auto_advance: true,
      };
    }
    
    return {
      ok: true,
      message: `Issue finalizada. Nenhuma issue pendente.`,
    };
  },
};
```

**Decisão pendente:** composição sempre ativa, ou flag `--auto-compose`?

#### A11 — Validação de pré-condições

**O quê:** antes de avançar fase, automaticamente valida pré-condições.

**Exemplo:**
```bash
prismanage agent phase commit
# Sistema automaticamente valida:
# "Validando pré-condições..."
# "✗ Árvore suja: 3 arquivos modificados"
# "Fase não avançada. Corrija: git add <arquivos> && git commit"
```

**Implementação:**
```javascript
// packages/cli/src/agent/phase/commit.mjs
export default {
  name: 'agent-phase-commit',
  
  async run() {
    // Valida pré-condições
    const treeStatus = execSync('git status --porcelain', { encoding: 'utf-8' });
    if (treeStatus.trim() === '') {
      return {
        ok: false,
        message: `Árvore limpa — nada para commitar`,
        fix_hint: `Modifique arquivos antes de commitar`,
      };
    }
    
    // ... lógica de commit ...
  },
};
```

**Decisão pendente:** validação sempre ativa, ou opt-in via flag `--validate-preconditions`?

### 5.4 Priorização final

**Wave 1 (P0 — crítico, 4h):**
- A1: Transições automáticas de fase (1h)
- A3: Orquestração de subagentes (2h)
- A4: Gates automáticos (1h)

**Wave 2 (P1 — importante, 6.5h):**
- A2: Pipeline de comandos (1.5h)
- A6: Rollback automático (1h)
- A7: Paralelismo automático (2h)
- A9: Checkpoint/restore (1h)
- A10: Composição de comandos (1h)
- A11: Validação de pré-condições (0.5h) — já parcialmente implementado

**Wave 3 (P2+P3 — nice-to-have, 2h):**
- A5: Retry automático (0.5h)
- A8: Detecção de deadlock (0.5h)
- A12: Notificação automática (0.5h)
- M1-M17: Melhorias de hooks + outras camadas (0.5h)

**Total completo:** 12.5h (automações) + 4h (melhorias) = **16.5h**.

**Mínimo viável:** A1 + A4 = **2h** (transições automáticas + gates automáticos).

**Recomendado:** Wave 1 (P0) = **4h** (transições + orquestração + gates).

### 5.5 Decisões pendentes (novas)

1. **A1:** Avanço automático sempre ativo, ou opt-in via `--auto-advance`?
2. **A3:** Invocar subagente automaticamente, ou só sugerir?
3. **A4:** Gates definidos na issue (playbook) ou hardcoded por fase?
4. **A2:** Gerar mensagem de commit automaticamente (IA) ou exigir humano?
5. **A6:** Rollback sempre ativo, ou só para erros específicos?
6. **A7:** Paralelismo automático sempre ativo, ou limitar a N worktrees?
7. **A9:** Restore automático, ou perguntar humano?
8. **A10:** Composição sempre ativa, ou flag `--auto-compose`?
9. **A11:** Validação sempre ativa, ou opt-in?
10. **Priorização:** Wave 1 (4h) ou mínimo viável (2h)?

---

## 6. Arquitetura proposta

### 4.1 Helper novo (`registry-helper.mjs`)

```javascript
/**
 * Retorna contexto estruturado da fase atual.
 * @returns {PhaseContext|null}
 */
export function getPhaseContext() {
  const data = readSessions();
  const sessionId = getCurrentSessionId();
  const session = data.sessions[sessionId];
  if (!session) return null;

  const idx = PHASES.indexOf(session.phase);
  const total = PHASES.length;
  const pct = Math.round(((idx + 1) / total) * 100);
  const hoursInPhase = (Date.now() - new Date(session.updatedAt)) / (1000 * 60 * 60);

  return {
    phase: session.phase,
    phaseIndex: idx,
    totalPhases: total,
    progress: `${pct}%`,
    progressBar: formatProgressBar(idx, total),
    type: session.type,
    issueId: session.metadata?.issueId,
    nextCommand: suggestNextCommand(session.phase),
    hoursInPhase: hoursInPhase.toFixed(1),
    updatedAt: session.updatedAt,
  };
}

function formatProgressBar(idx, total) {
  const filled = Math.round(((idx + 1) / total) * 12);
  return '█'.repeat(filled) + '░'.repeat(12 - filled);
}
```

### 4.2 Nova rule `phase-context.mjs`

```javascript
/**
 * rules/phase-context.mjs — SessionStart + PostToolUse (priority: 40).
 *
 * Responsabilidade: injetar contexto de fase (progress bar, próximo comando).
 * Não bloqueia — só adiciona contexto.
 */

import { hint } from '../actions/hint.mjs';

let helper = null;
try {
  helper = await import('../../../src/agent/lib/registry-helper.mjs');
} catch { /* fail-open */ }

export const meta = {
  name: 'phase-context',
  events: ['SessionStart', 'PostToolUse'],
  priority: 40,
  outputMode: 'combine',
};

export function matches(input) {
  if (!helper) return false;
  if (input.source !== undefined) return true; // SessionStart
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return cmd.includes('prismanage') || cmd.includes('agent phase');
}

export function execute(input) {
  try {
    const ctx = helper.getPhaseContext();
    if (!ctx) return null;

    const lines = [
      `🎯 ${ctx.progressBar} ${ctx.phaseIndex + 1}/${ctx.totalPhases}: ${ctx.phase}`,
    ];
    if (ctx.issueId) lines[0] += ` (issue #${ctx.issueId})`;
    if (ctx.nextCommand) lines.push(`   Próximo: \`${ctx.nextCommand}\``);

    // Phase-staleness (M4)
    if (parseFloat(ctx.hoursInPhase) > 4) {
      lines.push(`⚠️ Você está na fase '${ctx.phase}' há ${ctx.hoursInPhase} horas.`);
    }

    return hint(lines.join('\n'));
  } catch {
    return null; // fail-open
  }
}
```

### 4.3 Modificações nas rules existentes

**`session-rehydrate.mjs`** — adicionar fase + radar cross-session:

```javascript
// Após linha 129 (detectNewResources):
let phaseMsg = '';
let radarMsg = '';
try {
  const helper = await import('../../../src/agent/lib/registry-helper.mjs');
  const ctx = helper.getPhaseContext();
  if (ctx) {
    phaseMsg = `🎯 ${ctx.progressBar} ${ctx.phaseIndex + 1}/${ctx.totalPhases}: ${ctx.phase}`;
    if (ctx.issueId) phaseMsg += ` (issue #${ctx.issueId})`;
    if (ctx.nextCommand) phaseMsg += `\n     Próximo: \`${ctx.nextCommand}\``;
  }

  // Cross-session radar (M5)
  const sessions = helper.listSessions();
  if (sessions.length > 1) {
    const radar = sessions
      .filter(s => s.id !== helper.getCurrentSessionId())
      .map(s => {
        const idx = helper.PHASES.indexOf(s.phase);
        return `  • ${s.id.split('/').pop()} — fase: ${s.phase} (${idx + 1}/11)`;
      })
      .join('\n');
    if (radar) radarMsg = `📡 Radar de fases:\n${radar}`;
  }
} catch { /* fail-open */ }

// Adicionar nas linhas 134-139:
if (phaseMsg) lines.push('  • ' + phaseMsg);
if (radarMsg) lines.push(radarMsg);
```

**`dirty-tree.mjs`, `protected-branch.mjs`, `prismanage-lock.mjs`** — adicionar dica de fase (M3):

```javascript
// Função helper compartilhada (em lib/phase-hint.mjs):
export function getPhaseHint() {
  try {
    const helper = await import('../../../src/agent/lib/registry-helper.mjs');
    const ctx = helper.getPhaseContext();
    if (!ctx) return '';
    return `\n  🎯 Você está em fase: ${ctx.phase} (${ctx.phaseIndex + 1}/${ctx.totalPhases})`;
  } catch {
    return '';
  }
}

// Em cada rule, antes de deny():
const phaseHint = getPhaseHint();
return deny(`mensagem original${phaseHint}\n  💡 Dica: ...`);
```

**`clear-hint.mjs`** — phase-aware (M6):

```javascript
// Substituir mensagem genérica por:
try {
  const helper = await import('../../../src/agent/lib/registry-helper.mjs');
  const ctx = helper.getPhaseContext();
  if (ctx && ctx.phase === 'review') {
    return hint(
      `✓ Ciclo concluído (review → done).\n` +
      `  Próximo: \`${helper.suggestNextCommand('review')}\` ou \`/clear\` (reset contexto).`,
      'PostToolUse'
    );
  }
} catch { /* fail-open, segue com mensagem tradicional */ }

// Mensagem tradicional (fallback):
return hint('FRONTEIRA DE CONTEXTO: ...', 'PostToolUse');
```

---

## 7. Plano de implementação

### Wave 1 — Helper + nova rule (baixo risco, 1h)

**TG-01 — Melhorar `registry-helper.mjs`** (30min)
- [ ] Adicionar `getPhaseContext()` (retorna objeto estruturado)
- [ ] Adicionar `listSessions()` (re-exporta de phase-registry)
- [ ] Adicionar `PHASES` (re-exporta de phase-registry)
- [ ] Manter `getCurrentPhase()`, `getCurrentSessionType()` (compatibilidade)
- [ ] Deprecar `getContextualMessage()` (substituído por `getPhaseContext()`)
- [ ] Validar: `getPhaseContext()` retorna objeto com todos campos

**TG-02 — Criar `phase-context.mjs`** (30min)
- [ ] Criar rule seguindo contrato (meta, matches, execute)
- [ ] Importar `registry-helper.mjs` com fail-open
- [ ] Mostrar progress bar + próximo comando
- [ ] Adicionar staleness check (>4h)
- [ ] Validar: SessionStart injeta mensagem, PostToolUse só após prismanage

### Wave 2 — Modificações em rules existentes (risco médio, 1.5h)

**TG-03 — Modificar `session-rehydrate.mjs`** (30min)
- [ ] Adicionar fase atual (progress bar)
- [ ] Adicionar radar cross-session (>1 sessão)
- [ ] Validar: `/clear` mostra fase + radar

**TG-04 — Modificar denies (3 rules)** (45min)
- [ ] Criar `lib/phase-hint.mjs` (helper compartilhado)
- [ ] Modificar `dirty-tree.mjs` — adicionar fase + dica
- [ ] Modificar `protected-branch.mjs` — adicionar fase + dica
- [ ] Modificar `prismanage-lock.mjs` — adicionar fase + dica
- [ ] Validar: deny mostra fase + dica de como proceder

**TG-05 — Modificar `clear-hint.mjs`** (15min)
- [ ] Após `sync done`, sugerir `agent phase next`
- [ ] Validar: PostToolUse após `sync done` mostra mensagem phase-aware

### Wave 3 — Config + docs + testes (baixo risco, 1h)

**TG-06 — Atualizar config.json + docs** (30min)
- [ ] Adicionar `phase-context` no config (enabled: true, priority: 40)
- [ ] Atualizar `docs/arquitetura/sistemas/hooks.md` — nova rule + M1-M7
- [ ] Corrigir inconsistência: remover 'done' do JSDoc em phase-registry.mjs
- [ ] Padronizar `suggestNextCommand()` — retornar `{command, description}`
- [ ] Validar: `prismanage setup run claude --overwrite` provisiona rule nova

**TG-07 — Testes manuais** (30min)
- [ ] Rodar `prismanage agent phase gates` → verificar registry atualizado
- [ ] Rodar `/clear` → verificar `session-rehydrate` injeta fase + radar
- [ ] Rodar comando bloqueado (`git push`) → verificar deny mostra fase + dica
- [ ] Rodar `sync done` → verificar `clear-hint` sugere próximo phase-aware
- [ ] Validar fail-open: deletar registry temporariamente → hooks seguem funcionando
- [ ] Validar performance: hook adiciona < 10ms

**Critério de aceite total:**
- Zero hooks quebram quando registry não existe (fail-open)
- Mensagens phase-aware aparecem em SessionStart + PostToolUse (quando fase existe)
- Denies mostram fase atual + dica de como proceder
- Radar cross-session mostra todas as sessões ativas
- Performance: hook adiciona < 10ms (leitura de JSON é rápida)

---

## 8. Riscos e mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|
| Import relativo quebra em worktree | Média | Alto | Fail-open: se import falha, hook segue sem mensagem phase-aware |
| `registry-helper.mjs` lança erro | Baixa | Médio | Try/catch em toda rule → retorna null (permite) |
| Performance: leitura de registry em todo PreToolUse | Baixa | Baixo | Leitura de JSON pequeno (< 10KB) é < 10ms; aceitável |
| Mensagens phase-aware confundem agente | Baixa | Médio | Testar com 2-3 ciclos de issue; ajustar tom se necessário |
| Registry corrompido bloqueia hooks | Baixa | Alto | `readSessions()` já tem fallback: retorna `{sessions: {}}` se JSON inválido |
| Cross-session radar vaza informação | Baixa | Baixo | Radar mostra só fase + issueId (não conteúdo); aceitável |
| Phase-staleness gera falso positivo | Média | Baixo | Threshold 4h é conservador; ajustar se necessário |

---

## 9. Rollback

Cada TG é independente. Rollback é simples:

- **TG-01:** `git checkout HEAD~1 -- registry-helper.mjs`
- **TG-02:** deletar `phase-context.mjs` + remover do config.json
- **TG-03:** `git checkout HEAD~1 -- session-rehydrate.mjs`
- **TG-04:** `git checkout HEAD~1 -- dirty-tree.mjs protected-branch.mjs prismanage-lock.mjs` + deletar `lib/phase-hint.mjs`
- **TG-05:** `git checkout HEAD~1 -- clear-hint.mjs`
- **TG-06:** `git checkout HEAD~1 -- config.json hooks.md phase-registry.mjs`

**Rollback completo:** `git revert <merge-commit>` do PR de integração.

---

## 10. UX mockups — exemplos de mensagens

### 8.1 SessionStart após `/clear` (fase: gates, issue #436)

**Hoje:**

```
🧭 [prismanage] Re-hidratado apos clear — papel: ORQUESTRADOR (master/detached):
  • Estado: detached · sem PR · #398 "Detectar sessão SDK viva vs morta para…"
  • Agentes ativos: 3 agente(s) ativo(s) — integração: master · 3 órfão(s)
  • → próximo: prismanage github sync deps --milestone 23
```

**Phase-aware (M1 + M5):**

```
🧭 [prismanage] Re-hidratado apos clear — papel: ORQUESTRADOR (master/detached):
  • Estado: detached · sem PR · #398 "Detectar sessão SDK viva vs morta para…"
  • Agentes ativos: 3 agente(s) ativo(s) — integração: master · 3 órfão(s)
  • 🎯 ██████░░░░░░ 7/11: gates (issue #436)
       Próximo: `git add <arquivos> && git commit -m "..."`
  • 📡 Radar de fases:
    • worktrees/agent-abc — fase: review (10/11) — PR #456
    • worktrees/agent-xyz — fase: implement (6/11) — issue #437
  • → próximo da fila: prismanage github sync deps --milestone 23
```

### 8.2 PostToolUse após `prismanage agent phase gates` (transição: implement → gates)

**Hoje:**

```
(sem mensagem — PostToolUse não injeta contexto após comandos prismanage)
```

**Phase-aware (M2):**

```
✓ Fase avançou: implement → gates (1.2s)
  🎯 ██████░░░░░░ 7/11: gates
  Próximo: `git add <arquivos> && git commit -m "..."`
```

### 8.3 PreToolUse deny — `git push` em fase push (M3)

**Hoje:**

```
✗ Fluxo travado no prismanage: comando cru de publicacao detectado.
  Use: prismanage github sync pr <substring> (ou sync push).
```

**Phase-aware:**

```
✗ Fluxo travado no prismanage: comando cru 'git push' detectado.
  🎯 Você está em fase: push (9/11)
  💡 Dica: use equivalente phase-aware.
     Comando: `prismanage agent phase push`
```

### 8.4 PreToolUse deny — `git pull` com árvore suja em fase commit (M3)

**Hoje:**

```
✗ prismanage: 'git pull' no working dir PRINCIPAL com árvore suja pode gerar
  conflito/stash-pop (foi o que quebrou o calendar.tsx).
  Use uma worktree isolada (prismanage agent sync start <nome>).
```

**Phase-aware:**

```
✗ prismanage: 'git pull' no working dir PRINCIPAL com árvore suja pode gerar
  conflito/stash-pop (foi o que quebrou o calendar.tsx).
  🎯 Você está em fase: commit (8/11)
  💡 Dica: stage arquivos e commit primeiro, depois faça pull.
     Comando: `git add <arquivos> && git commit -m "..."`
```

### 8.5 SessionStart — sessão stale (>4h na mesma fase) (M4)

**Hoje:**

```
🧭 [prismanage] Re-hidratado apos clear — papel: AGENTE do thread refactor/issue-436:
  • Estado: refactor/issue-436 · PR #456 · gates
  • → próximo: prismanage github sync push
```

**Phase-aware:**

```
🧭 [prismanage] Re-hidratado apos clear — papel: AGENTE do thread refactor/issue-436:
  • Estado: refactor/issue-436 · PR #456 · gates
  • 🎯 ██████░░░░░░ 7/11: gates (issue #436)
       Próximo: `git add <arquivos> && git commit -m "..."`
  • ⚠️ Você está na fase 'gates' há 5.2 horas.
       Isso pode indicar:
       - Gates falharam (verificar output de tsc/testes)
       - Esqueceu de avançar fase (use `prismanage agent phase next`)
       - Está trabalhando em outra coisa (use `prismanage agent phase current`)
  • → próximo: prismanage github sync push
```

### 8.6 PostToolUse após `prismanage github sync done` (M6)

**Hoje:**

```
FRONTEIRA DE CONTEXTO: uma issue foi mergeada com sucesso e não há trabalho pendente
imediato. Se o próximo passo é uma NOVA issue (diferente da atual), considere sugerir
/clear ao usuário — o hook session-rehydrate re-injeta o estado atualizado.
```

**Phase-aware:**

```
✓ Ciclo concluído (review → done).
  🎯 ████████████ 11/11: review (issue #436)
  Próximo: `prismanage agent phase discover` (nova issue) ou `/clear` (reset contexto).
```

---

## 11. Trade-offs e alternativas rejeitadas

### 9.1 Phase-progress bar (M1)

**Alternativa A:** mostrar só texto ("Fase 7/11: gates")
- **Prós:** mais simples, menos ruído visual
- **Contras:** menos intuitivo, agente não vê progresso visual
- **Decisão:** usar progress bar (visual) — mais intuitivo

**Alternativa B:** mostrar progress bar em todo PostToolUse
- **Prós:** agente sempre vê progresso
- **Contras:** ruído excessivo (cada comando Bash injeta mensagem)
- **Decisão:** mostrar só em SessionStart + PostToolUse após comandos prismanage

### 9.2 Phase-transition detection (M2)

**Alternativa A:** persistir `phaseBefore` em arquivo temporário
- **Prós:** preciso (compara antes/depois)
- **Contras:** complexidade alta (criar/ler/deletar arquivo temporário)
- **Decisão:** rejeitada — usar `updatedAt` do registry (mais simples)

**Alternativa B:** comparar `updatedAt` com timestamp do PostToolUse
- **Prós:** simples (sem arquivo temporário)
- **Contras:** pode gerar falso positivo se outro processo atualizou registry
- **Decisão:** aceitável — falso positivo é raro e inofensivo

### 9.3 Phase-specific deny messages (M3)

**Alternativa A:** deny mostra só fase atual (sem dica)
- **Prós:** mensagem mais curta
- **Contras:** agente não sabe como proceder
- **Decisão:** rejeitada — dica é essencial para agente avançar

**Alternativa B:** deny mostra fase + dica genérica ("use prismanage")
- **Prós:** mensagem mais curta que M3
- **Contras:** dica não é específica da fase
- **Decisão:** rejeitada — dica específica da fase é mais útil

### 9.4 Phase-staleness check (M4)

**Alternativa A:** threshold 2h (mais agressivo)
- **Prós:** detecta travamento mais rápido
- **Contras:** muitos falso positivos (implementação legítima pode levar >2h)
- **Decisão:** rejeitada — 4h é conservador o suficiente

**Alternativa B:** threshold 8h (mais relaxado)
- **Prós:** zero falso positivo
- **Contras:** detecta travamento muito tarde
- **Decisão:** rejeitada — 4h é balanceado

### 9.5 Cross-session phase radar (M5)

**Alternativa A:** mostrar todas as sessões ativas
- **Prós:** visão completa do que outras sessões estão fazendo
- **Contras:** pode vazar informação (issueId de outras sessões)
- **Decisão:** aceitável — issueId é público (GitHub)

**Alternativa B:** mostrar só sessões na mesma issue/milestone
- **Prós:** mais focado, menos ruído
- **Contras:** não vê sessões em outras issues (pode haver colisão)
- **Decisão:** rejeitada — visão completa é mais útil

### 9.6 Helper estruturado (M7)

**Alternativa A:** manter `getContextualMessage()` (string formatada)
- **Prós:** mais simples, menos código
- **Contras:** hooks não podem customizar mensagem
- **Decisão:** rejeitada — flexibilidade é essencial

**Alternativa B:** retornar objeto estruturado + manter `getContextualMessage()` (compatibilidade)
- **Prós:** flexível + compatível
- **Contras:** dois APIs para mesma coisa (confusão)
- **Decisão:** retornar objeto estruturado, deprecar `getContextualMessage()`

---

## 12. Métricas de sucesso

### 10.1 Métricas quantitativas

| Métrica | Como medir | Meta |
|---|---|---|
| **Tempo de hook** | `performance.now()` antes/depois de `getPhaseContext()` | < 10ms |
| **Taxa de fail-open** | Contar quantas vezes `try/catch` pegou erro | < 1% das invocações |
| **Adoção de fases** | Contar quantas sessões usam `agent phase` | > 50% das sessões em 30 dias |
| **Redução de erros** | Contar denies que mencionam fase vs denies genéricos | > 80% dos denies são phase-aware |

### 10.2 Métricas qualitativas

| Métrica | Como medir | Meta |
|---|---|---|
| **Clareza das mensagens** | Feedback humano (1-5) após 2 semanas de uso | ≥ 4/5 |
| **Utilidade das dicas** | Feedback humano (1-5) após 2 semanas de uso | ≥ 4/5 |
| **Ruído visual** | Feedback humano (1-5) — 1=muito ruído, 5=sem ruído | ≥ 3/5 |

### 10.3 Como coletar feedback

**Opção A:** pesquisa manual (humano avalia após 2 semanas)
- **Prós:** simples, não precisa de código
- **Contras:** subjetivo, demorado
- **Decisão:** usar esta opção agora

**Opção B:** logger de feedback (hook injeta pergunta, agente responde)
- **Prós:** automatizado, escalável
- **Contras:** complexidade alta, ruído
- **Decisão:** rejeitada — pesquisa manual é suficiente

---

## 13. Dependências entre melhorias

### 11.1 Grafo de dependências

```
M7 (helper estruturado)
  ↓
M1 (progress bar) ← M7
M2 (transition detection) ← M7
M3 (deny messages) ← M7
M4 (staleness check) ← M7
M5 (cross-session radar) ← M7
M6 (clear-hint phase-aware) ← M7
```

**Conclusão:** M7 é pré-requisito para todas as outras. Precisamos implementar M7 primeiro.

### 11.2 Ordem de implementação

**Wave 1 (pré-requisitos):**
- TG-01: M7 (helper estruturado)
- TG-02: M1 (progress bar) — depende de M7

**Wave 2 (melhorias independentes):**
- TG-03: M4 (staleness check) — depende de M7
- TG-04: M3 (deny messages) — depende de M7
- TG-05: M6 (clear-hint phase-aware) — depende de M7

**Wave 3 (melhorias avançadas):**
- TG-06: M2 (transition detection) — depende de M7
- TG-07: M5 (cross-session radar) — depende de M7

---

## 14. Custo vs valor — priorização

### 12.1 Matriz custo vs valor

| Melhoria | Custo (horas) | Valor (1-5) | Razão (valor/custo) | Prioridade |
|---|---|---|---|---|
| M7 (helper estruturado) | 0.5h | 5 (pré-requisito) | 10 | P0 |
| M1 (progress bar) | 0.5h | 4 (visual) | 8 | P0 |
| M3 (deny messages) | 0.75h | 4 (utilidade) | 5.3 | P1 |
| M4 (staleness check) | 0.25h | 3 (debug) | 12 | P1 |
| M6 (clear-hint phase-aware) | 0.25h | 3 (clareza) | 12 | P1 |
| M2 (transition detection) | 0.5h | 3 (feedback) | 6 | P2 |
| M5 (cross-session radar) | 0.5h | 3 (visibilidade) | 6 | P2 |

### 12.2 Recomendação de rollout

**Rollout mínimo (P0):** M7 + M1 (1h)
- Helper estruturado + progress bar
- Valor: agente vê progresso visual
- Custo: baixo

**Rollout recomendado (P0 + P1):** M7 + M1 + M3 + M4 + M6 (2.25h)
- Helper + progress bar + denies phase-aware + staleness + clear-hint
- Valor: experiência completa phase-aware
- Custo: médio

**Rollout completo (P0 + P1 + P2):** M7 + M1 + M2 + M3 + M4 + M5 + M6 (3.25h)
- Todas as melhorias
- Valor: experiência máxima
- Custo: alto

**Decisão:** começar com rollout recomendado (P0 + P1), avaliar feedback, decidir se vale P2.

---

## 15. Feedback loops — como ajustar

### 13.1 Coleta de feedback

**Semana 1-2:** uso intensivo das melhorias P0 + P1
- Humano anota problemas, sugestões, ruído
- Orquestrador registra em `.prismanage/feedback/hooks-phases.md`

**Semana 3:** revisão de feedback
- Orquestrador compila feedback em relatório
- Humano decide: ajustar, deprecar, ou manter

**Semana 4+:** implementação de ajustes
- Se feedback é positivo: implementar P2
- Se feedback é negativo: ajustar P0 + P1
- Se feedback é misto: ajustar melhorias específicas

### 13.2 Critérios de ajuste

| Sinal | Ação |
|---|---|
| "Muita mensagem" | Reduzir escopo (ex.: PostToolUse só após `agent phase`) |
| "Mensagem não ajuda" | Ajustar tom (mais prescritivo ou mais informativo) |
| "Progress bar não ajuda" | Remover progress bar, manter texto |
| "Staleness gera falso positivo" | Ajustar threshold (4h → 6h) |
| "Radar não ajuda" | Remover radar cross-session |

---

## 16. Decisões pendentes (precisa humano)

1. **Prioridade da rule `phase-context`:** 40 (entre rehydrate e clear-hint) parece correto? Ou should ser maior (ex.: 60) para aparecer por último?

2. **Escopo de PostToolUse:** mostrar fase só após comandos `prismanage`/`agent phase` (filtrado) ou em todo PostToolUse?

3. **Mensagens de deny:** progress bar + dica é suficiente? Ou should ser mais prescritivo (ex.: "você está em fase gates — resolva conflitos e avance com `agent phase commit`")?

4. **Phase-staleness threshold:** 4h é conservador o suficiente? Ou should ser 2h (mais agressivo) ou 8h (mais relaxado)?

5. **Cross-session radar:** mostrar todas as sessões ou só as que estão na mesma issue/milestone?

6. **Solução de localização:** import relativo (simples, frágil) agora ou wrapper via spawn (robusto, mais lento) desde o início?

7. **Inconsistência 'done':** remover do JSDoc (alinha com D-05) ou documentar como fase especial (estado final)?

8. **`suggestNextCommand()`:** padronizar para `{command, description}` agora ou manter string e documentar limitação?

9. **Ordem de waves:** Wave 1 → 2 → 3 sequencial, ou agrupar (Wave 1+2 juntas, Wave 3 separada)?

---

## 17. Relacionados

- Spec canônica: `docs/especificacoes/registry-phases/` (PRD, EARS, tasks, decisions)
- Status da spec: `docs/especificacoes/registry-phases/status.md` (Fase 5 bloqueada)
- Arquitetura de hooks: `docs/arquitetura/sistemas/hooks.md`
- Phase-registry: `packages/cli/src/agent/lib/phase-registry.mjs`
- Registry-helper: `packages/cli/src/agent/lib/registry-helper.mjs`
- Registry de sessions: `.prismanage/registry/sessions.json`

---

**Próximo passo:** humano revisa §16 (decisões pendentes) → aprova proposta → orquestrador cria worktree isolada (`prismanage agent sync start hooks-phases-f1`) → inicia Wave 1 (TG-01 + TG-02).

# Isolamento

> **Público:** humano coordenador que precisa entender como trabalhar sem colidir com outros agentes/sessões.  
> **Pergunta que responde:** "Onde eu trabalho — e por que não posso editar direto no master?"
>
> Este doc descreve o modelo de isolamento do prismanage: **Agent SDK** como padrão, **worktrees manuais** como legado, e o **modelo master-fixo** que libera o dir principal.

---

## 1. O problema

Se você e outro agente (ou outra sessão sua) editam o mesmo working dir ao mesmo tempo, um pode sobrescrever o trabalho do outro. O git não avisa — simplesmente engole.

**Solução:** cada sessão/agent trabalha numa **worktree isolada** (cópia independente do repo, compartilhando o mesmo `.git`). Assim, cada um tem seu próprio espaço de trabalho, e o merge acontece de forma controlada no final.

---

## 2. Modelo atual: Agent SDK como padrão

O **Agent SDK do Claude Code** é o mecanismo oficial de isolamento. Quando você delega uma tarefa via workflow `agent-task` ou subagente com `isolation:'worktree'`, o SDK:

1. Cria uma worktree temporária em `.claude/worktrees/`
2. Faz checkout da branch de trabalho
3. Roda o agente lá
4. Retorna o resultado (branch com commits)
5. Destrói a worktree automaticamente (se não houver mudanças)

**Exemplo:**

```javascript
Workflow({ 
  name: 'agent-task', 
  args: { 
    task: "Implementar feature X", 
    context: "Issue #123, branch feat/issue-123" 
  } 
})
```

O workflow cria a worktree, o agente trabalha lá, e você recebe a branch pronta para review/merge.

**Vantagens:**
- Zero gerenciamento manual (SDK cuida do ciclo de vida)
- Não acumula worktrees órfãs
- Integrado ao radar de colisão do Claude Code

---

## 3. Worktrees manuais (legado/depreciado)

Antes do Agent SDK, o prismanage tinha um sistema manual de worktrees em `worktrees/<nome>/`. Esse sistema ainda existe para compatibilidade, mas **não é recomendado para novos usos**.

**Diferenças:**

| Aspecto | Agent SDK | Worktrees manuais |
|---|---|---|
| Onde vive | `.claude/worktrees/` | `worktrees/` |
| Ciclo de vida | Automático (SDK gerencia) | Manual (você cria/remove) |
| Radar de colisão | Integrado | Requer `agent check status` |
| Merge | Retornado pelo workflow | `agent sync merge <nome>` |
| Limpeza | Automática | Manual (`agent sync finish/remove`) |

**Quando ainda usar worktrees manuais:**
- Multi-CLI sem SDK (ex: Kimi Code + Claude Code ao mesmo tempo)
- Cadeias de issues dependentes (mesma worktree para múltiplas issues)
- Debug de worktrees órfãs (recuperação de trabalho perdido)

---

## 4. Modelo master-fixo (simplificado)

O **dir principal** (onde você abre o Claude Code normalmente) deve estar em **detached HEAD no topo de master** — nunca com `master` checked-out. Isso libera o ref `master` para ser alvo de merge das worktrees.

**Por que?** Se o dir principal tem `master` checked-out, e uma worktree tenta fazer merge para `master`, o git bloqueia (branch em uso). Com detached HEAD, `master` é só um ponteiro — qualquer worktree pode avançá-lo via fast-forward.

**Como configurar:**

```bash
# No dir principal (uma vez)
prismanage agent sync detach
```

Isso faz `git checkout --detach HEAD` e deixa o dir principal no topo de master sem segurar o ref.

**Regras:**
- **Dir principal = detached no topo de master** (nunca `master` checked-out)
- **Trabalho de agente → worktree SDK** (`.claude/worktrees/`, ciclo automático)
- **Multi-CLI manual → worktrees/**<nome>` (ciclo manual, legado)

---

## 5. Guards que protegem o dir principal

Mesmo com detached HEAD, o dir principal é compartilhado entre sessões. Por isso, **guards** bloqueiam operações arriscadas:

| Guard | O que bloqueia | Por quê |
|---|---|---|
| `dirty-tree` | Sync/reescrita (`stash`, `pull`, `merge`, `rebase`, `checkout`, `switch`) em árvore suja | Evita perder trabalho não commitado |
| `protected-branch` | Início de trabalho (`commit`, `checkout -b`, `switch -c`) em branch protegida / behind / não detached | Dir principal não é lugar de trabalho ativo |

**Exemplo:** você tenta `git pull` no dir principal com arquivos não commitados. O `dirty-tree` bloqueia com mensagem: "Árvore suja — commite ou use worktree". A solução é commite (se for trabalho legítimo do dir principal) ou use worktree (se for trabalho de agente).

---

## 6. Radar de colisão

Mesmo com isolamento, dois agentes podem tocar os **mesmos arquivos** em worktrees diferentes. O **radar de colisão** detecta isso antes do merge:

```bash
prismanage agent check status
```

Mostra:
- Quais arquivos foram tocados por 2+ agentes
- Qual worktree tem precedência (mais recente)
- Sugestão: resolve conflito manualmente antes do merge

**Exemplo:** agente A e agente B ambos editam `src/lib/utils.mjs`. O radar mostra o overlap. Você decide: merge manual (resolve conflito), ou descarta um dos trabalhos (`agent sync remove <nome> --force`).

---

## 7. Visão futura: SDK-only

A tendência é **abandonar worktrees manuais** e usar **apenas Agent SDK**. Motivos:

- SDK gerencia ciclo de vida automaticamente (zero órfãs)
- Integrado ao Claude Code (radar, hooks, guards)
- Menos comandos para o humano decorar
- Menos superfície para bugs de sincronização

**Migração:** worktrees existentes em `worktrees/` devem ser migradas para `.claude/worktrees/` via `agent sync finish` + recriar com SDK. Novos usos devem ignorar `worktrees/` completamente.

---

## 8. Para se aprofundar

- **Ciclo de vida** — `docs/arquitetura/operacoes/ciclo-de-vida.md` — onde o isolamento entra no fluxo
- **Gates e hooks** — `docs/arquitetura/operacoes/gates-e-hooks.md` — como os guards bloqueiam operações arriscadas
- **Papéis de agente** — `docs/arquitetura/operacoes/papeis.md` — quem trabalha em qual worktree
- **Sistema de agentes (técnico)** — `docs/arquitetura/sistemas/agents.md` — arquitetura do Agent SDK

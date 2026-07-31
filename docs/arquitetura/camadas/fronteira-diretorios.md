# Fronteira de diretórios: `.claude/` × `.prismanage/` × `worktrees/`

> Doc explicativo (S4 da #182). Sem código — só clareza sobre quem é dono de quê.

## Os três diretórios

| Diretório | Dono | Propósito | Versionado? |
|-----------|------|-----------|-------------|
| `.claude/` | **Claude Code** (harness) | Configuração do Claude Code: hooks vivos, agents, workflows, skills, commands, instructions, settings. O prismanage **só provisiona templates** (`setup run claude`), nunca gerencia runtime. | ✅ Sim (compartilhado entre worktrees via git) |
| `.prismanage/` | **Prismanage CLI** | Estado do prismanage: `config.json` (versionado), `sessions.json`/`agents-state.json`/`milestone-active.json` (efêmeros, gitignored). | Parcial (só `config.json`) |
| `worktrees/` | **Multi-CLI manual** (fallback) | Worktrees para outros CLIs (Kimi, Z.AI) que não usam Agent SDK. **Não é o caminho padrão** — Claude Code usa `.claude/worktrees/` (SDK isolation). | ❌ Gitignored (paths locais) |

## Quem cria o quê

### `.claude/` — Claude Code (harness)

- **Runtime**: hooks (`pretool-guard.mjs`, `session-guard.mjs`, etc.), agents (`.claude/agents/`), workflows (`.claude/workflows/`), skills, commands, instructions.
- **Provisionamento**: `prismanage setup run claude` copia templates de `packages/cli/templates/claude/` para `.claude/`. Depois disso, o Claude Code é dono — o prismanage não toca.
- **Worktrees SDK**: `.claude/worktrees/` é criado pelo Agent SDK (`isolation: 'worktree'`). Nomes opacos (`agent-<task-id>`), ciclo automático (cria/remove sozinho).
- **Settings**: `settings.json` (versionado, compartilhado), `settings.local.json` (gitignored, por máquina).

### `.prismanage/` — Prismanage CLI

- **Versionado**: `config.json` (configuração do projeto, personas, providers).
- **Efêmero (gitignored)**:
  - `sessions.json` — registry de sessões ativas (round-robin de personas).
  - `agents-state.json` — assignments efêmeros (derivados em runtime).
  - `milestone-active.json` — estado do milestone ativo.
  - `agent-comms/` — mailboxes hub-and-spoke (ephemeral).
  - `falhas.md` — inventário de falhas (append-only, mas não versionado por ser state de máquina).

### `worktrees/` — Multi-CLI manual (fallback)

- **Só para trabalho sem SDK**: outra janela/CLI (Kimi, Z.AI) que precisa de worktree manual.
- **Nomes legíveis**: `worktrees/ide`, `worktrees/issue-182`, etc.
- **Ciclo manual**: `prismanage agent sync start/finish/remove` (ou `git worktree add/remove` cru).
- **Claude Code NUNCA usa isso** — usa `.claude/worktrees/` (SDK isolation).

## Fronteira clara: Claude Code vs Prismanage

```
┌─────────────────────────────────────────────────────────────┐
│  .claude/                          .prismanage/             │
│  ────────                          ────────────             │
│  Dono: Claude Code (harness)       Dono: Prismanage CLI     │
│                                     │                       │
│  Runtime:                           config.json (versionado)│
│    hooks/ ← vivo                    sessions.json (efêmero) │
│    agents/ ← vivo                   agents-state.json       │
│    workflows/ ← vivo                milestone-active.json   │
│    skills/ ← vivo                   agent-comms/            │
│    commands/ ← vivo                 falhas.md               │
│    instructions/ ← vivo                                     │
│    settings.json ← versionado                               │
│    settings.local.json ← local                              │
│    worktrees/ ← SDK isolation                               │
│                                                             │
│  Provisionamento:                                           │
│    prismanage setup run claude → copia templates            │
│    Depois: Claude Code é dono, prismanage não toca          │
└─────────────────────────────────────────────────────────────┘
```

## Worktrees: SDK vs Manual

| Aspecto | `.claude/worktrees/` (SDK) | `worktrees/` (manual) |
|---------|---------------------------|----------------------|
| **Quem cria** | Agent SDK (`isolation: 'worktree'`) | `git worktree add` ou `prismanage agent sync start` |
| **Nomes** | Opacos (`agent-<task-id>`) | Legíveis (`issue-182`, `ide`) |
| **Ciclo** | Automático (SDK cria/remove) | Manual (humano/agente) |
| **Quando usar** | **Sempre** que Claude Code roda subagente isolado | Só quando outro CLI (Kimi/Z.AI) precisa |
| **Prismanage vê?** | Sim (`agent check list` reconcilia) | Sim (é o registry original) |

## Regras de ouro

1. **Claude Code trabalha em `.claude/worktrees/`** (SDK isolation). Nunca em `worktrees/`.
2. **Prismanage provisiona `.claude/`** (`setup run claude`), mas não gerencia runtime.
3. **`worktrees/` é fallback** para multi-CLI manual. Se só usa Claude Code, nunca toca aqui.
4. **`.claude/` é versionado** (compartilhado entre worktrees). `.prismanage/` efêmero é gitignored.
5. **Orfandade**: worktree SDK órfã após crash → `prismanage agent sync prune` limpa. Worktree manual órfã → `git worktree remove` ou `prismanage agent sync remove`.

## Exemplo prático

**Cenário**: você abre uma sessão Claude Code para implementar a issue #182.

1. Claude Code cria worktree SDK: `.claude/worktrees/agent-a1b2c3/` (nome opaco).
2. Implementador roda isolado nessa worktree (SDK isolation).
3. Prismanage registry (`sessions.json`) marca: task-id `a1b2c3`, issue `#182`, persona `Cleverson`.
4. `prismanage agent check list` mostra: worktree SDK + issue + persona (reconciliou).
5. Merge acontece → SDK remove a worktree automaticamente.
6. Se crashar antes do merge → `prismanage agent sync prune` detecta órfã e limpa.

**Nunca acontece**: Claude Code criar worktree em `worktrees/issue-182/`. Isso só se outro CLI (Kimi/Z.AI) estiver trabalhando na mesma issue (raro).

---

**Refs**: #182 (S4), D-07 (SDK-first), memories `orchestrator-worktree-not-syncstart`, `app-layer-zero-git-gh-cru`, `prismanage-local-vs-global-bin`.

# Fronteiras de propriedade: `.claude/` × `.prismanage/` × `worktrees/`

> Documento explicativo (S4 da issue #182). Sem código — descreve **quem é dono
> de quê** e **qual gatilho** cria cada coisa, para acabar com a ambiguidade que
> gerava worktrees órfãs e estado espalhado.

## Princípio (D-07: SDK-first)

O motor de execução isolada de agentes de sessão Claude é o **Agent SDK do Claude
Code** — não o prismanage. O prismanage é a **camada de registro e observação**
por cima. A dor de 2026-07-19 nunca foi "existem dois diretórios de worktree";
foi "é ambíguo qual usar, e os órfãos acumulam". A cura é **desambiguar, não
unificar**: um dono e um gatilho claros para cada diretório.

## As três camadas

| Diretório | Dono | Gatilho que cria | Versionado? |
|---|---|---|---|
| `.claude/` | Harness do Claude Code | Sessão Claude / `prismanage setup run claude` (só templates) | Parcial (templates sim; runtime não) |
| `.prismanage/` | prismanage | `prismanage setup` / execução dos comandos | Config sim; estado efêmero não |
| `worktrees/` | prismanage (multi-CLI manual) | `prismanage agent sync start` | Não (gitignored) |

### `.claude/` — harness do Claude Code

Runtime do Claude Code. O prismanage **provisiona templates** aqui via
`setup run claude` (agents, workflows, hooks, settings), mas **nunca gerencia o
runtime**.

- `.claude/worktrees/` — worktrees do **Agent SDK** (`isolation:'worktree'`).
  Nomes opacos `agent-<task-id>`, ciclo de vida **automático** (criadas e
  destruídas pelo SDK). É o caminho **padrão** para trabalho isolado de agentes
  Claude.
- `.claude/agents/`, `.claude/workflows/`, `.claude/hooks/` — personas, workflows
  e hooks vivos. Os `.md`/`.mjs` vivos podem ficar gitignored e defasar até um
  `prismanage setup run claude --overwrite` — a **fonte** deles são os templates
  em `packages/cli/templates/claude/`.
- Estado de runtime (checkpoints, mailbox, registry, locks, scheduled tasks) —
  gitignored via `.git/info/exclude` / `.gitignore`.

**Regra:** o prismanage lê `.claude/worktrees/` para **observar** (radar,
reconciliação de órfãos), mas quem cria/destrói é o SDK.

### `.prismanage/` — estado do prismanage

- `config.json` — configuração **versionada** (blocos `agents`, `issues`,
  `journal`, `git`, `specs`…).
- `sessions.json`, `agents-state.json`, `.milestone-active.json` — estado
  **efêmero por máquina** (registry de personas por sessão, `active_issue`,
  milestone ativo). **Gitignored.** São escritos por **código do prismanage**
  (`src/agent/sync/session.mjs`, `src/agent/lib/state.mjs`, `lib/resolver.mjs`),
  não pelo SDK/harness.

**Regra:** config é histórico do produto (commita); estado é da máquina (não
commita).

### `worktrees/` — worktrees manuais multi-CLI

Reservado ao caso **SEM SDK**: outra janela/CLI (Kimi, Z.AI) que precisa de
worktree manual com nome legível. Criadas por `prismanage agent sync start
<nome>` (branch `agent/<nome>`), integradas por `agent sync merge/finish`, merge
**local** (sem remoto). **Gitignored** (paths locais da máquina).

**Regra:** é **fallback**, não caminho padrão. Trabalho de sessão Claude usa a
worktree SDK (`.claude/worktrees/`).

## Árvore de decisão: onde meu trabalho isolado deve morar?

```
Sou uma sessão / subagente do Claude Code?
├── SIM → worktree SDK (isolation:'worktree'). Nome opaco, ciclo automático.
│         NUNCA edite/commite no dir principal compartilhado.
└── NÃO (Kimi / Z.AI / outra CLI sem SDK)
          → worktrees/<nome> via `prismanage agent sync start`. Nome legível, ciclo manual.
```

## O que é ortogonal a tudo isso

O valor único do prismanage **não depende** de onde a worktree mora:

- **Radar de colisão** — `agent check status` / `detectOverlaps` (arquivos tocados por 2+ agentes).
- **Merge/ff seguro** — `mergeAgent` (status `conflict` / `pending` / `merged`); `master` só avança quando não está checked-out em nenhuma worktree (modelo master-fixo).
- **Guards** — hooks que barram verbos git de sync numa árvore suja no dir principal.

Esses serviços observam e protegem qualquer worktree, SDK ou manual. Por isso
**não é preciso unificar namespace** para mantê-los.

## Invariante-resumo

- **1 escritor por working dir.** Nunca edite/commite no dir principal compartilhado.
- **Dir principal = master-fixo** (detached no topo de `master`; nenhuma worktree segura o ref → merges de agente sempre fazem fast-forward).
- **Trabalho Claude → worktree SDK. Multi-CLI → `worktrees/`. Config → commita; estado → não.**

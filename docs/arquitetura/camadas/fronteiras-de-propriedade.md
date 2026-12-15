# Fronteiras de propriedade: `.claude/` × `.senescal/` × `worktrees/`

> Documento explicativo (S4 da issue #182). Sem código — descreve **quem é dono
> de quê** e **qual gatilho** cria cada coisa, para acabar com a ambiguidade que
> gerava worktrees órfãs e estado espalhado.

## Princípio (D-07: SDK-first)

O motor de execução isolada de agentes de sessão Claude é o **Agent SDK do Claude
Code** — não o senescal. O senescal é a **camada de registro e observação**
por cima. A dor de 2026-07-19 nunca foi "existem dois diretórios de worktree";
foi "é ambíguo qual usar, e os órfãos acumulam". A cura é **desambiguar, não
unificar**: um dono e um gatilho claros para cada diretório.

## As três camadas

| Diretório | Dono | Gatilho que cria | Versionado? |
|---|---|---|---|
| `.claude/` | Harness do Claude Code | Sessão Claude / `senescal setup run claude` (só templates) | Sim — versionado tracked (110 arquivos, medição 2026-12-15); só locais gitignored via `.claude/.gitignore` interno (`settings.local.json`, `worktrees/`, `plans/`, locks) |
| `.senescal/` | senescal | `senescal setup` / execução dos comandos | Config sim; estado efêmero não |
| `worktrees/` | senescal (multi-CLI manual) | `senescal agent sync start` | Não (gitignored) |

### `.claude/` — harness do Claude Code

Runtime do Claude Code. O senescal **provisiona templates** aqui via
`setup run claude` (agents, workflows, hooks, settings), mas **nunca gerencia o
runtime**.

- `.claude/worktrees/` — worktrees do **Agent SDK** (`isolation:'worktree'`).
  Nomes opacos `agent-<task-id>`, ciclo de vida **automático** (criadas e
  destruídas pelo SDK). É o caminho **padrão** para trabalho isolado de agentes
  Claude.
- `.claude/agents/`, `.claude/workflows/`, `.claude/hooks/` — personas, workflows
  e hooks vivos. São **versionados tracked** (compartilhados entre worktrees via
  git), materializados a partir dos templates em
  `packages/cli/templates/claude/` por `senescal setup run claude` (default
  sobrescreve; `--preserve-existing` pula). Edição direta em `.claude/` defasa
  do template — a **fonte** é o template, não a cópia provisionada.
- Estado local do harness em `.claude/` — gitignored **só** via
  `.claude/.gitignore` interno (versionado), que tem 5 entradas:
  `.agent-seen.json`, `scheduled_tasks.lock`, `settings.local.json`, `plans/`,
  `worktrees/`. O resto de `.claude/` é tracked.
- Estado efêmero do **senescal** (mailboxes `agent-comms/`, `registry/`,
  `sessions.json`, `agents-state.json`) **não** mora em `.claude/` — mora em
  `.senescal/` e é ignorado pela raiz (`.gitignore:40` agent-comms, `:60`
  registry, `:32`/`:45` sessions/agents-state; conferido com
  `git check-ignore -v`) — ver a seção `.senescal/` abaixo.

**Regra:** o senescal lê `.claude/worktrees/` para **observar** (radar,
reconciliação de órfãos), mas quem cria/destrói é o SDK.

### `.senescal/` — estado do senescal

- `config.json` — configuração **versionada** (blocos `agents`, `issues`,
  `journal`, `git`, `specs`…).
- `agents.json` — personas **versionadas** (fonte primária; campo `personas`).
  `config.json:agents.personas` é só fallback depreciado
  (`src/lib/agents-registry.mjs`).
- `sessions.json`, `agents-state.json`, `milestone-active.json` — estado
  **efêmero por máquina** (registry de personas por sessão, `active_issue`,
  milestone ativo; sem ponto no nome do arquivo). **Gitignored.** São escritos
  por **código do senescal** (`src/agent/sync/session.mjs`,
  `src/agent/lib/state.mjs`, compostos via `src/agent/lib/resolver.mjs`),
  não pelo SDK/harness.

**Regra:** config é histórico do produto (commita); estado é da máquina (não
commita).

### `worktrees/` — worktrees manuais multi-CLI

Reservado ao caso **SEM SDK**: outra janela/CLI (Kimi, Z.AI) que precisa de
worktree manual com nome legível. Criadas por `senescal agent sync start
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
          → worktrees/<nome> via `senescal agent sync start`. Nome legível, ciclo manual.
```

## O que é ortogonal a tudo isso

O valor único do senescal **não depende** de onde a worktree mora:

- **Radar de colisão** — `agent check status` / `detectOverlaps` (arquivos tocados por 2+ agentes).
- **Merge/ff seguro** — `mergeAgent` (status `conflict` / `pending` / `merged`); `master` só avança quando não está checked-out em nenhuma worktree (modelo master-fixo).
- **Guards** — hooks que barram verbos git de sync numa árvore suja no dir principal.

Esses serviços observam e protegem qualquer worktree, SDK ou manual. Por isso
**não é preciso unificar namespace** para mantê-los.

## Invariante-resumo

- **1 escritor por working dir.** Nunca edite/commite no dir principal compartilhado.
- **Dir principal = master-fixo** (detached no topo de `master`; nenhuma worktree segura o ref → merges de agente sempre fazem fast-forward).
- **Trabalho Claude → worktree SDK. Multi-CLI → `worktrees/`. Config → commita; estado → não.**

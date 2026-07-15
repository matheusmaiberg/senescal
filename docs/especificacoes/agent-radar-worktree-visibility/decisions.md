---
feature: "agent-radar-worktree-visibility"
type: decisions
title: "Radar de sessões — visibilidade das worktrees do Claude Code — Decisões"
updated: "2026-07-15" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
aliases: ["agent-radar-worktree-visibility-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# Radar de sessões — visibilidade das worktrees do Claude Code — Decisões (log ADR-lite)

> Registro do **porquê**. Append-only: não apague; marque como `revisada` e adicione a nova.
> Mantenha a mais recente no topo.

## D-03 — `claude-session` é um KIND novo na reconciliação, nunca prunável
- **Data:** 2026-07-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** worktree git real sob `.claude/worktrees/` com branch fora de `agent/*` vira
  `KIND.CLAUDE_SESSION` em `reconcileWorktrees` — fora de `PRUNABLE_KINDS`, reportada como
  sessão intocada (não como aviso de resíduo).
- **Contexto / porquê:** hoje ela cai em `ORPHAN_UNTRACKED_WORKTREE` — já warn-only (sem
  perda de dados), mas semanticamente errado: uma sessão VIVA do Claude Code é apresentada
  como "item de limpeza", induzindo o operador a removê-la à mão. O vocabulário fechado de
  KINDs existe exatamente para dar semântica ao GC; um estado novo pede um KIND novo, não a
  reciclagem de um rótulo de órfão.
- **Alternativas rejeitadas:** (a) reusar `ACTIVE` — mentiria `registered`/convenção e
  misturaria sessões que `sync finish/merge` sabe encerrar com sessões que NÃO sabe;
  (b) manter `ORPHAN_UNTRACKED_WORKTREE` e só mudar o texto — o consumidor programático
  (filtro por `kind`) continuaria sem conseguir distinguir sessão viva de resíduo real.
- **Impacto:** RAD-007, RAD-008; `src/agent/lib/worktrees.mjs`, `src/agent/sync/prune.mjs`,
  `src/agent/check/list.mjs`.

## D-02 — Descoberta ancorada na worktree PRINCIPAL, não em `ctx.paths.root`
- **Data:** 2026-07-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** `worktreesRoot()`/`claudeWorktreesRoot()` (e tudo que deriva deles: registry,
  roots do GC, guarda de escopo do prune) passam a ancorar em `mainWorktreePath(ctx)` =
  primeira entrada de `git worktree list --porcelain` (garantia do git: a principal vem
  primeiro — `check/session.mjs` já se apoia nisso), com fallback `ctx.paths.root` fora de
  repo git.
- **Contexto / porquê:** reproduzido neste repo: rodando de dentro de
  `.claude/worktrees/<x>`, o GC devolve `items: []` (os roots resolvem para DENTRO da
  worktree vinculada e nenhuma worktree real casa com eles) — exatamente onde as sessões do
  Claude Code rodam, o radar fica duplamente cego. O mesmo defeito de ancoragem já produziu
  worktrees ANINHADAS reais (`worktrees/docs-workflow/worktrees/corrupt-test`) quando
  `agent sync start` rodou de uma worktree. Um repo tem UM conjunto de worktrees e UM
  registry; a descoberta não pode depender do cwd.
- **Alternativas rejeitadas:** (a) `git rev-parse --git-common-dir` + `dirname` — funciona,
  mas adiciona um segundo mecanismo git quando `listWorktrees()` já é chamado em todos os
  fluxos envolvidos (custo zero de spawn extra); (b) corrigir só `gatherGcInput` e deixar
  `worktreesRoot()` como está — manteria o registry por-worktree (metadata `base`/`task`
  silenciosamente perdida ao rodar de worktree vinculada) e a guarda de escopo do prune
  desalinhada com o inventário.
- **Impacto:** RAD-002; `src/agent/lib/worktree.mjs` (ponto único), herdado por
  `sync/prune.mjs`, `check/list.mjs`, `check/status.mjs`.

## D-01 — Centralizar a descoberta num helper único (`listSessions`) em vez de corrigir cada check
- **Data:** 2026-07-15
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** criar `listSessions(ctx)` em `src/agent/lib/worktree.mjs` — união dos agentes
  prismanage (`listAgents`, branch `agent/*`) e das sessões Claude Code (worktrees git reais
  sob `<principal>/.claude/worktrees/`), cada entrada com `source` e `id` únicos. Os checks
  de radar (`check list`, `check status`, `check session`) consomem SÓ esse helper;
  `listAgents` permanece intacto como fonte dos fluxos destrutivos.
- **Contexto / porquê:** o gap nasceu exatamente de descoberta espalhada: o GC
  (`gatherGcInput`) aprendeu a varrer os dois paths, mas os checks de colisão continuaram no
  filtro `branchPrefix` de `listAgents` — a consciência existia em UM ponto e não propagou.
  Corrigir check a check re-duplicaria o filtro e voltaria a divergir na próxima mudança
  (mesmo padrão do repo: coleta única `gatherGcInput` → classificação pura
  `reconcileWorktrees`). Consumidores futuros (hook `session-rehydrate`, orquestrador) ganham
  a visão unificada de graça.
- **Alternativas rejeitadas:**
  - **(a) Corrigir cada check separadamente** — 3 cópias do mesmo filtro de path/branch;
    drift garantido (foi assim que o gap nasceu). Rejeitada por DRY.
  - **(b) Registrar as worktrees do Claude Code no `.registry.json`** — o registry é
    metadata que o `agent sync start` ESCREVE; o harness do Claude Code não escreve nele e
    não há hook confiável no ciclo de vida `EnterWorktree`/remoção — o registro nasceria
    dessincronizado (fantasmas permanentes). A fonte da verdade de existência já é
    `git worktree list`; basta consumi-la.
  - **(c) Estender `listAgents` para incluir as sessões claude-code** — vazaria sessões do
    Claude Code para os caminhos DESTRUTIVOS que consomem `listAgents` hoje
    (`sync remove` → `teardownAgent` apaga worktree + branch + registry). Separar
    leitura-radar (listSessions) de gestão-de-ciclo-de-vida (listAgents) é a fronteira de
    segurança.
- **Impacto:** RAD-001, RAD-003..006, RAD-009..011; `src/agent/lib/worktree.mjs`,
  `src/agent/check/{list,status,session}.mjs`, `src/agent/sync/remove.mjs`.

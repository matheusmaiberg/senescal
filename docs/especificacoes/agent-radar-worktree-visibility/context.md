---
feature: "agent-radar-worktree-visibility"
type: context
title: "Radar de sessões — visibilidade das worktrees do Claude Code — Contexto"
updated: "2026-07-15" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
aliases: ["agent-radar-worktree-visibility-context"]
cssclasses: [spec, spec-context]
tags: [spec, context]
---

# Radar de sessões — visibilidade das worktrees do Claude Code — Contexto para o agente (onboarding)

## Leia primeiro (na ordem)
1. `packages/cli/src/agent/lib/worktree.mjs` — TODO o helper de descoberta vive aqui
   (`listAgents`, `worktreesRoot`, `claudeWorktreesRoot`, `agentFiles`, `detectOverlaps`,
   `gatherGcInput`); é onde nascem `mainWorktreePath` e `listSessions`.
2. `packages/cli/src/agent/lib/worktrees.mjs` — classificação PURA do GC
   (`reconcileWorktrees`, `KIND`, `PRUNABLE_KINDS`); o header documenta o diagnóstico
   original do resíduo invisível.
3. `packages/cli/src/agent/check/status.mjs` — o radar de colisão (consumidor principal).
4. `packages/cli/src/agent/check/list.mjs` e `src/agent/sync/prune.mjs` — consumidores do
   GC; note o filtro `kind !== KIND.ACTIVE` (debris) no list.
5. `packages/cli/test/agent-sync-prune.test.mjs` e `test/agent-worktrees-reconcile.test.mjs`
   — fixtures de repo temp e estilo de teste a espelhar.
6. [prd.md](prd.md) §3 — estado atual com linhas exatas; [decisions.md](decisions.md) —
   D-01..D-03 (não re-litigar).

## Padrão a espelhar
Coleta impura ÚNICA + classificação pura: `gatherGcInput(ctx)` (fs/git) →
`reconcileWorktrees(input)` (pura, testável com objetos literais). `listSessions` segue a
mesma filosofia: descoberta num ponto só, consumidores burros.

## Glossário do domínio
- **Agente (prismanage)** — worktree em `worktrees/<nome>` + branch `agent/<nome>`, criada
  por `agent sync start`, com entrada no `.registry.json`.
- **Sessão Claude Code** — worktree em `.claude/worktrees/<nome>` + branch
  `worktree-<nome>`, criada pelo harness (`EnterWorktree`/`--worktree`); NUNCA está no
  registry. O "nome amigável" da UI do Claude Code não é objeto git.
- **Worktree principal** — primeira entrada de `git worktree list --porcelain` (garantia do
  git); as demais são "vinculadas".
- **Debris** — item do GC que não é sessão ativa (dir vazio, dangling, registro fantasma).
- **Radar** — cruzamento de arquivos tocados (`agentFiles` × `detectOverlaps`) para alertar
  colisão de merge ANTES do conflito.

## Invariantes inquebráveis
- `reconcileWorktrees` permanece PURA: zero fs/git/rede dentro dela.
- Fluxos destrutivos (`sync remove/finish/merge`, `PRUNABLE_KINDS`) NUNCA alcançam uma
  worktree do Claude Code — o prismanage enxerga, não gerencia.
- A `message` de `agent check list` preserva a substring `agente(s) ativo` (o hook
  `templates/claude/hooks/session-rehydrate.mjs` greppa esse literal).
- Comparação de paths no Windows: sempre via normalização case-insensitive (ver `keyOf` em
  `worktrees.mjs`) — nunca `===` cru.
- Dinheiro/datas/enums não se aplicam aqui; a moeda desta feature é PATH — normalize sempre.

## Do / Don't
- ✅ Testar com o bin LOCAL: `node packages/cli/bin/prismanage.mjs agent check ...`
- ✅ Repo temp por teste (mkdtemp) como em `agent-sync-prune.test.mjs`.
- ❌ Não usar o `prismanage` global (pnpm) — não vê a worktree (memória do repo).
- ❌ Não gravar sessões claude-code no `.registry.json` (D-01 alternativa b, rejeitada).
- ❌ Não duplicar filtro de branch/path num check — tudo vem de `listSessions`.

## Comandos úteis
- Suite do pacote: `cd packages/cli && node --test`
- Um arquivo: `cd packages/cli && node --test test/agent-sessions.test.mjs`
- Gate de specs: `node packages/cli/bin/prismanage.mjs docs check conventions`
- Reprodução do gap: `node packages/cli/bin/prismanage.mjs agent check list --json` de
  dentro de uma worktree `.claude/worktrees/` (gc vazio) vs da principal.

## Links externos
- git worktree (ordem do list, porcelain): https://git-scm.com/docs/git-worktree

## Fonte de verdade
A existência de worktrees/sessões é SEMPRE `git worktree list` (parseado em
`packages/cli/src/lib/git.mjs::listWorktrees`); o `.registry.json` é só metadata de agentes
prismanage. Quando esta spec e o código divergirem após a implementação, o contrato vivo é
`packages/cli/src/agent/lib/worktree.mjs`.

---
feature: "agent-radar-worktree-visibility"
type: status
title: "Radar de sessões — visibilidade das worktrees do Claude Code — Status"
status: not-started  # draft | not-started | in-progress | blocked | shipped | done
owner: "matheusmaiberg"     # quem decide o que está bloqueado por decisão de negócio
updated: "2026-07-15" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
branch: "worktree-agent-a0273ab6ee4e6cd0b"   # branch de trabalho (da spec; a impl terá a sua)
prefix: "RAD"   # prefixo EARS
depends_on: []
required_by: []
aliases: ["agent-radar-worktree-visibility-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Radar de sessões — visibilidade das worktrees do Claude Code — STATUS (estado vivo)

## TL;DR
Spec completa e validada; implementação não começou. O radar de colisão multi-sessão
(`agent check list/status/session`) é cego para worktrees do Claude Code
(`.claude/worktrees/`, branches `worktree-*`) e para execução de dentro de worktrees
vinculadas (ancoragem em `ctx.paths.root`). Correção: helper único `listSessions` +
ancoragem na worktree principal + KIND `claude-session`. 7 TGs, sem bloqueadores.

## Feito ✅
- [x] Investigação do código real (paths e linhas no prd.md §3) + reprodução dupla do gap
      (de dentro da worktree vinculada: `gc.items = []`; da principal: sessão viva rotulada
      `orphan-untracked-worktree`)
- [x] Spec núcleo preenchida (prd/ears/tasks/decisions/context/tests) — 11 requisitos RAD,
      7 TGs, 3 decisões registradas

## Em progresso 🔄
- (nada)

## Falta ⏳
- [ ] TG-01 — ancoragem na worktree principal · additivo
- [ ] TG-02 — KIND `claude-session` (reconcile puro) · additivo
- [ ] TG-03 — `listSessions(ctx)` unificado · additivo
- [ ] TG-04 — `check list` + `prune` consomem o helper · additivo
- [ ] TG-05 — `check status` radar unificado · additivo
- [ ] TG-06 — `check session` resumo por source · additivo
- [ ] TG-07 — guarda no `sync remove` · additivo

## Bloqueado 🚫
- (nada)

## Dependências
- **Depende de (upstream):** nenhuma — mudança local ao pacote `packages/cli`.
- **É dependência de (downstream):** orquestração multi-sessão confiável (o orquestrador usa
  `.claude/worktrees/` por causa do deadlock do `agent sync start` — ver memória do repo);
  hook `session-rehydrate` (roster completo de sessões).

## Como retomar (próximo passo concreto)
Executar TG-01 do [tasks.md](tasks.md): Wave 1 = testes de ancoragem em
`packages/cli/test/agent-sessions.test.mjs` (repo temp + worktree vinculada; ver fixtures de
`agent-sync-prune.test.mjs` como modelo). Validar sempre com o bin local:
`node packages/cli/bin/prismanage.mjs agent check list --json`.

## Verificação
Baseline pré-implementação: `cd packages/cli && node --test` verde (suite atual);
`docs check conventions` verde para esta spec. Nenhum código de produção tocado ainda.

---
feature: "agent-radar-worktree-visibility"
type: status
title: "Radar de sessões — visibilidade das worktrees do Claude Code — Status"
status: in-progress  # draft | not-started | in-progress | blocked | shipped | done
owner: "matheusmaiberg"     # quem decide o que está bloqueado por decisão de negócio
updated: "2026-07-15" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
branch: "worktree-caso7-radar-worktree"   # branch de implementação
prefix: "RAD"   # prefixo EARS
depends_on: []
required_by: []
aliases: ["agent-radar-worktree-visibility-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Radar de sessões — visibilidade das worktrees do Claude Code — STATUS (estado vivo)

## TL;DR
Implementação COMPLETA (7 TGs) na branch `worktree-caso7-radar-worktree`. O radar de
colisão multi-sessão (`agent check list/status/session`) agora enxerga as worktrees do
Claude Code (`.claude/worktrees/`, branches `worktree-*`) e funciona de dentro de worktrees
vinculadas. Helper único `listSessions` + ancoragem na worktree principal + KIND
`claude-session`. 758 testes verde; validado em campo (4 sessões vivas: 2 prismanage + 2
claude-code, incluindo detecção de branch já absorvida).

## Feito ✅
- [x] Investigação do código real + reprodução dupla do gap
- [x] Spec núcleo preenchida (11 requisitos RAD, 7 TGs, 3 decisões)
- [x] TG-01 — ancoragem na worktree principal (`mainWorktreePath`) · RAD-002
- [x] TG-02 — KIND `claude-session` (reconcile puro) · RAD-007/008
- [x] TG-03 — `listSessions(ctx)` unificado (source/id) · RAD-001/006
- [x] TG-04 — `check list` + `prune` consomem o helper · RAD-003/011
- [x] TG-05 — `check status` radar unificado + resolução por id · RAD-004/005
- [x] TG-06 — `check session` resumo por source · RAD-009
- [x] TG-07 — guarda no `sync remove` (recusa claude) · RAD-010/011
- [x] Verificação: 758 testes verde, lint limpo, anti-pattern check (descoberta só em lib/),
      validação manual e2e com bin local

## Em progresso 🔄
- (nada — aguardando review/merge do PR)

## Falta ⏳
- [ ] Review + merge do PR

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

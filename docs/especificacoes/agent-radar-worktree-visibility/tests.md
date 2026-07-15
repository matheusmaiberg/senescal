---
feature: "agent-radar-worktree-visibility"
type: tests
title: "Radar de sessões — visibilidade das worktrees do Claude Code — Testes"
updated: "2026-07-15" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
aliases: ["agent-radar-worktree-visibility-tests"]
cssclasses: [spec, spec-tests]
tags: [spec, tests]
---

# Testes — Radar de sessões — visibilidade das worktrees do Claude Code

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [tasks.md](tasks.md)

## Estratégia

Duas camadas, espelhando o padrão já estabelecido no pacote:
1. **Unit puro** sobre `reconcileWorktrees` (objetos literais, zero fs/git) — modelo:
   `test/agent-worktrees-reconcile.test.mjs`. Cobre a classificação `claude-session`.
2. **Integração com repo git temporário** (mkdtemp + `git init` + `git worktree add`) —
   modelo: `test/agent-sync-prune.test.mjs`. Cobre ancoragem na principal, `listSessions`,
   e os checks fim-a-fim (o coração é RAD-004: colisão entre uma worktree `agent/*` e uma
   `.claude/worktrees/`). Runner nativo: `node --test` (sem vitest neste pacote).

## Cobertura por requisito

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RAD-001 | integration | `packages/cli/test/agent-sessions.test.mjs` (novo) | `[ ]` |
| RAD-002 | integration | `packages/cli/test/agent-sessions.test.mjs` | `[ ]` |
| RAD-003 | integration | `packages/cli/test/agent-sync-prune.test.mjs` (estender) | `[ ]` |
| RAD-004 | integration | `packages/cli/test/agent-sessions.test.mjs` | `[ ]` |
| RAD-005 | integration | `packages/cli/test/agent-sessions.test.mjs` | `[ ]` |
| RAD-006 | integration | `packages/cli/test/agent-sessions.test.mjs` | `[ ]` |
| RAD-007 | unit | `packages/cli/test/agent-worktrees-reconcile.test.mjs` (estender) | `[ ]` |
| RAD-008 | unit | `packages/cli/test/agent-worktrees-reconcile.test.mjs` | `[ ]` |
| RAD-009 | integration | `packages/cli/test/session.test.mjs` (estender) | `[ ]` |
| RAD-010 | integration | `packages/cli/test/agent-sessions.test.mjs` | `[ ]` |
| RAD-011 | integration | suite inteira verde + assert da substring `agente(s) ativo` | `[ ]` |

## Comandos

```bash
# Todos os testes do pacote CLI
cd packages/cli && node --test

# Só os testes novos da feature
cd packages/cli && node --test test/agent-sessions.test.mjs

# Gate de specs
node packages/cli/bin/prismanage.mjs docs check conventions
```

## Fora de escopo (explícito)

- Ciclo de vida real do harness do Claude Code (`EnterWorktree` criando/removendo worktrees)
  — simulado com `git worktree add` em `.claude/worktrees/` + branch `worktree-<nome>`; o
  harness não é executável em CI.
- Deadlock do pretool-guard com `agent sync start` — outra spec.
- Comportamento do hook `session-rehydrate` fim-a-fim — coberto indiretamente pelo assert da
  substring `agente(s) ativo` (RAD-011).

## Gaps conhecidos

- [ ] Colisão de paths case-insensitive Windows vs Linux em CI — garantir que os testes de
      ancoragem usem `keyOf`-like comparação, não string crua.
- [ ] Worktrees ANINHADAS pré-existentes (`worktrees/x/worktrees/y`, resíduo do bug de
      ancoragem) — comportamento do inventário documentado mas não normatizado (fora dos
      não-objetivos; ver prd.md §2).

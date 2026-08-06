---
feature: "registry-phases"
type: context
title: "Registry Consolidado + Agent Phases — Contexto"
updated: "2026-08-06"
created: "2026-08-06"
aliases: ["registry-phases-context"]
cssclasses: [spec, spec-context]
tags: [spec, context]
---

# Registry Consolidado + Agent Phases — Contexto para o agente (onboarding)

## Leia primeiro (na ordem)

1. `docs/arquitetura/operacoes/ciclo-de-vida.md` — as 11 fases do ciclo de vida (o que estamos formalizando)
2. `docs/arquitetura/operacoes/visao-geral.md` — entry-point da arquitetura
3. `.prismanage/agents.json` — estado atual de personas (o que vamos migrar)
4. `.claude/hooks/config.json` — hooks atuais (o que vamos integrar com registry)
5. `src/agent/sync/*.mjs` — comandos existentes de agent (o que vamos complementar com phases)
6. `src/github/sync/*.mjs` — comandos existentes de github sync (candidatos a "stale")

## Padrão a espelhar

**Ports & Adapters funcional:**
- Port: `src/lib/registry.mjs` (interface do registry)
- Adapter: `src/adapters/git.mjs`, `src/adapters/ide.mjs` (implementações)
- Wiring: factory function, nunca `new Service(...)`

**Exemplo no repo:** `src/github/lib/transport/graphql.mjs` (port) + `src/github/lib/mutations.mjs` (adapter)

## Glossário do domínio

- **Registry** — fonte única de verdade para estado de sessões, worktrees, agents, milestones (`.prismanage/registry/`)
- **Phase** — uma das 11 fases do ciclo de vida (discover, context, create, validate, start, implement, gates, commit, push, pr, review)
- **Session** — instância de trabalho ativa (linkada a worktree, agent, milestone, issue)
- **Stale** — comando antigo marcado para monitoramento de uso (candidato a deprecar)
- **Type** — tipo de fluxo (issue, docs, chore) — determina quais fases são executadas

## Invariantes inquebráveis

- **Compatibilidade total:** comandos antigos continuam funcionando (zero quebras)
- **Atomic writes:** registry não pode corromper dados (write-atômico ou rollback)
- **Fail-open:** hooks com bug nunca bloqueiam trabalho legítimo
- **1 escritor por working dir:** nunca editar registry de múltiplas sessões simultaneamente
- **Registry é aditivo:** nunca remove dados, só adiciona/atualiza

## Do / Don't

- ✅ Criar registry como fonte única de verdade
- ✅ Implementar `agent phase` como complemento (não substituição) de comandos existentes
- ✅ Usar estratégia "stale" para monitorar uso antes de deprecar
- ✅ Integrar hooks com registry (mensagens contextuais)
- ❌ Quebrar comandos existentes (agent sync, github sync, etc.)
- ❌ Migrar dados de uma vez (migração gradual)
- ❌ Deprecar comandos sem evidência de uso (2 semanas de monitoramento)
- ❌ Expor dados sensíveis no registry (tokens, senhas)

## Comandos úteis

- Typecheck: `cd packages/cli && pnpm exec tsc -b`
- Testes do CLI: `cd packages/cli && pnpm exec vitest run`
- Validar registry: `cat .prismanage/registry/sessions.json | jq .`
- Listar worktrees: `git worktree list`
- Ver hooks: `cat .claude/hooks/config.json | jq .`

## Links externos

- Issue #436 — https://github.com/matheusmaiberg/prismanage.ai/issues/436
- Docs de operações — `docs/arquitetura/operacoes/`
- Sistema de hooks — `docs/arquitetura/sistemas/hooks.md`

## Fonte de verdade

Quando doc e código divergem:
- **Schema do registry:** `.prismanage/registry/*.json` (código é a verdade)
- **Comandos agent phase:** `src/agent/phase/*.mjs` (código é a verdade)
- **Hooks:** `.claude/hooks/config.json` (código é a verdade)
- **Fluxo de fases:** `docs/arquitetura/operacoes/ciclo-de-vida.md` (doc é a verdade)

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

1. **`packages/cli/docs/desacoplamento-pragmatico.md`** — plano canônico de arquitetura/desacoplamento (LEITURA OBRIGATÓRIA, precede esta spec)
2. **`docs/arquitetura/operacoes/gates-e-hooks.md`** — gates e hooks atuais (o que vamos integrar com registry)
3. **`docs/arquitetura/operacoes/gates-e-hooks.md`** — entry-point da arquitetura de operações
4. **`.prismanage/agents.json`** — estado atual de personas (o que vamos migrar para registry/agents.json)
5. **`.prismanage/agents-state.json`** — estado atual de agentes ativos (o que vamos migrar para registry/agents.json)
6. **`.claude/hooks/config.json`** — hooks atuais (o que vamos integrar com registry)
7. **`packages/cli/src/agent/lib/session-registry.mjs`** — módulo existente que será substituído por registry-sessions.mjs
8. **`packages/cli/src/agent/lib/state.mjs`** — módulo existente que será substituído por registry-agents.mjs
9. **`packages/cli/src/lib/agents-registry.mjs`** — módulo existente que será substituído por registry-agents.mjs
10. **`packages/cli/src/agent/sync/*.mjs`** — comandos existentes de agent (candidatos a flag `--legacy`)
11. **`packages/cli/src/github/sync/*.mjs`** — comandos existentes de github sync (candidatos a flag `--legacy`)

## Código existente relacionado (será substituído)

**Módulos que serão substituídos (não estendidos):**

| Módulo existente | Responsabilidade | Substituído por |
|---|---|---|
| `src/agent/lib/session-registry.mjs` | Port `SessionRegistry` + `PersonaSource`, adapter `JsonFileSessionRegistry`, file locking, atomic writes, round-robin | `src/agent/phase/registry-sessions.mjs` |
| `src/agent/lib/state.mjs` | `AgentStateStore`, read-modify-write com tmp+rename | `src/agent/phase/registry-agents.mjs` |
| `src/lib/agents-registry.mjs` | Personas versionadas, fallback para config.json | `src/agent/phase/registry-agents.mjs` |

**Nota:** Estes módulos já praticam ports & adapters (ISP). A spec cria módulos NOVOS que substituem os antigos, não os estende. Os antigos são deletados após 60 dias de compatibilidade.

## Padrão a espelhar

**Ports & Adapters funcional (ISP):**
- **Port:** `@typedef` JSDoc definindo contrato (ex.: `SessionRegistry`, `WorktreeRegistry`)
- **Adapter:** módulo que implementa o port (ex.: `JsonFileSessionRegistry`)
- **Wiring:** factory function (ex.: `createSessionRegistry(rootPath, config)`), nunca `new Service(...)`
- **Assert:** função `assert*` que valida o contrato em runtime

**Exemplo no repo (será substituído, mas padrão vale):** `src/agent/lib/session-registry.mjs` (port `SessionRegistry` em JSDoc) + adapter `JsonFileSessionRegistry` + factory `createSessionRegistry`.

**Exemplo de port real:** `src/agent/lib/contracts/worktree-ports.mjs` (Port `GitPort`/`ShellPort` com `assertGitPort`/`assertShellPort`).

**Exemplo de IDE port:** `src/agent/sync/ide-ports.mjs` (Port `IDESessionPort` com `assertIDESessionPort`).

## Glossário do domínio

- **Registry** — fonte única de verdade para estado de sessões, worktrees, agents, milestones (`.prismanage/registry/`)
- **Phase** — uma das 11 fases do ciclo de vida (discover, context, create, validate, start, implement, gates, commit, push, pr, review). "done" NÃO é fase (é estado final). "current" e "next" são meta-comandos, não fases.
- **Session** — instância de trabalho ativa (linkada a worktree, agent, milestone, issue)
- **Stale** — comando antigo marcado com flag `--legacy` para monitoramento de uso (candidato a deprecar após 60 dias se <5 usos/mês)
- **Type** — tipo de fluxo (issue, docs, chore) — determina quais fases são executadas
- **Port** — interface em JSDoc (`@typedef`) que define contrato
- **Adapter** — módulo que implementa o port (ex.: JSON-file, sqlite, serviço)
- **Factory function** — função que cria instância do adapter (wiring)

## Invariantes inquebráveis

- **Compatibilidade total:** comandos antigos continuam funcionando por 60 dias (zero quebras imediatas)
- **Write atômico por arquivo:** tmp+rename+lock (zero corrupção por arquivo); design sem atomicidade cross-file (cada arquivo self-contained)
- **Fail-open:** hooks com bug nunca bloqueiam trabalho legítimo (3 camadas: entry-point, engine, rule)
- **1 escritor por working dir:** nunca editar registry de múltiplas sessões simultaneamente
- **Registry é aditivo:** nunca remove dados, só adiciona/atualiza (exceto após 60 dias, quando arquivos antigos são deletados)
- **ISP (Interface Segregation):** um módulo por domínio (registry-sessions.mjs, registry-worktrees.mjs, etc.), não god-module
- **Ports & Adapters:** cada módulo tem Port (typedef JSDoc) + Adapter (implementação) + Factory function

## Do / Don't

- ✅ Criar registry como fonte única de verdade (`.prismanage/registry/`)
- ✅ Criar módulos novos (`registry-*.mjs`) que substituem antigos (session-registry.mjs, state.mjs, agents-registry.mjs)
- ✅ Implementar `agent phase` como complemento (não substituição) de comandos existentes
- ✅ Usar estratégia "stale" com critérios objetivos ("<5 usos/mês após 60 dias = candidato a deprecar")
- ✅ Integrar hooks com registry (mensagens contextuais baseadas em fase)
- ✅ Seguir padrão ISP (um módulo por domínio)
- ✅ Usar ports & adapters (typedef JSDoc + adapter + factory)
- ❌ Quebrar comandos existentes (agent sync, github sync, etc.) durante 60 dias
- ❌ Criar god-module `src/lib/registry.mjs` (viola ISP)
- ❌ Estender módulos antigos (session-registry.mjs, state.mjs, agents-registry.mjs) — criar novos
- ❌ Atomicidade cross-file (cada arquivo é self-contained)
- ❌ Deprecar comandos sem evidência de uso (60 dias de monitoramento)
- ❌ Expor dados sensíveis no registry (tokens, senhas)

## Comandos úteis

- Typecheck: `cd packages/cli && pnpm exec tsc -b`
- Testes do CLI: `cd packages/cli && pnpm exec vitest run`
- Validar registry: `cat .prismanage/registry/sessions.json | jq .`
- Listar worktrees: `git worktree list`
- Ver hooks: `cat .claude/hooks/config.json | jq .`
- Ver módulos existentes: `ls packages/cli/src/agent/lib/` (session-registry.mjs, state.mjs)

## Links externos

- Issue #436 — https://github.com/matheusmaiberg/prismanage.ai/issues/436
- Docs de operações — `docs/arquitetura/operacoes/`
- Sistema de hooks — `.claude/hooks/*.mjs`
- Plano de desacoplamento — `packages/cli/docs/desacoplamento-pragmatico.md`

## Fonte de verdade

Quando doc e código divergem:
- **Schema do registry:** `.prismanage/registry/*.json` (código é a verdade)
- **Módulos registry:** `packages/cli/src/agent/phase/registry-*.mjs` (código é a verdade)
- **Comandos agent phase:** `packages/cli/src/agent/phase/phase.mjs` (código é a verdade)
- **Hooks:** `.claude/hooks/*.mjs` (código é a verdade)
- **Fluxo de fases:** `docs/especificacoes/registry-phases/prd.md` (doc é a verdade, já que ciclo-de-vida.md não está em master)

## Paths (IMPORTANTE)

Todos os paths de código usam prefixo `packages/cli/src/`:
- **Módulos registry:** `packages/cli/src/agent/phase/registry-*.mjs` (NÃO `src/agent/phase/`)
- **Módulos antigos:** `packages/cli/src/agent/lib/session-registry.mjs` (NÃO `src/agent/lib/`)
- **Hooks:** `.claude/hooks/*.mjs` (NÃO config.json — hooks são arquivos .mjs)
- **Registry:** `.prismanage/registry/*.json` (NÃO `.prismanage/*.json`)

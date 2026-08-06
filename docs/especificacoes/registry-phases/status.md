---
feature: "registry-phases"
type: status
title: "Registry Consolidado + Agent Phases — Status"
status: draft
owner: "Matheus (humano coordenador)"
updated: "2026-08-06"
created: "2026-08-06"
branch: "feat/issue-436"
prefix: "RP"
issue: "436"
milestone: "23"
depends_on: []
required_by: []
aliases: ["registry-phases-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Registry Consolidado + Agent Phases — STATUS (estado vivo)

## TL;DR

Spec revisada e validada pelo orquestrador. Findings P0/P1/P2 dos subagentes (pr-reviewer, analista, spec-planner) foram corrigidos. Decisões arquiteturais tomadas (D-01..D-10). Próximo passo: criar worktree isolada e iniciar Fase 1 (schema do registry).

**Resumo das decisões:**
- **Arquivos:** `.prismanage/registry/` como fonte única (migrar dados existentes, deletar antigos após 60 dias)
- **Módulos:** novos (`registry-*.mjs`) substituem antigos (session-registry.mjs, state.mjs, agents-registry.mjs)
- **Fases:** 11 (discover..review), "done" não é fase, "current"/"next" são meta-comandos
- **Arquitetura:** ISP — módulos segregados por domínio
- **Atomicidade:** design sem atomicidade cross-file (cada arquivo self-contained)
- **Stale:** critérios objetivos ("<5 usos/mês após 60 dias = candidato a deprecar")
- **Validação:** orquestrador revisa manualmente (sem subagentes)

## Feito ✅

- [x] Spec scaffold criada — `docs/especificacoes/registry-phases/`
- [x] PRD preenchido e revisado — contexto, objetivos, solução, riscos, decisões tomadas
- [x] EARS preenchido e revisado — 40 requisitos testáveis (RP-001..RP-040)
- [x] Tasks preenchido e revisado — 22 TGs em 8 fases
- [x] Decisions preenchido e revisado — 10 decisões arquiteturais (D-01..D-10)
- [x] Context preenchido e revisado — onboarding para agentes, referência a desacoplamento-pragmatico.md
- [x] Validação com subagentes — pr-reviewer (12 findings), analista (12 riscos), spec-planner (19 gaps)
- [x] Correção dos findings P0 — schema conflict (mapear arquivos existentes), referência fantasma (definir 11 fases na spec), off-by-one (11 fases exatas)
- [x] Correção dos findings P1 — ISP violation (módulos segregados), triple source of truth (consolidar no registry novo), adapters fantasma (referenciar módulos reais), tests.md stub (removido, validação manual)
- [x] Correção dos findings P2 — DRY violation (phase.mjs único), estratégia stale com critérios, atomicidade cross-file (design sem), metadata drift (branch/milestone corretos), TG-11 confunde config com código (modificar .mjs)
- [x] Correção dos gaps do spec-planner — paths corrigidos (packages/cli/src/agent/phase/), decisões pendentes resolvidas, RP-005 com critério testável, TG-01/TG-10 consolidados, session-registry.mjs referenciado, desacoplamento-pragmatico.md citado
- [x] Issue #436 criada — https://github.com/matheusmaiberg/prismanage.ai/issues/436
- [x] PR #437 criado — https://github.com/matheusmaiberg/prismanage.ai/pull/437

## Em progresso 🔄

- [~] Revisão final do orquestrador — validando correções da spec

## Falta ⏳

- [ ] Criar worktree isolada: `prismanage agent sync start registry-phases-f1`
- [ ] Fase 1: Schema do Registry (TG-01..TG-04) — criar `.prismanage/registry/` com 4 arquivos JSON
- [ ] Fase 2: Migração de dados (TG-05..TG-07) — migrar sessions.json, agents-state.json, agents.json
- [ ] Fase 3: Módulos novos (TG-08..TG-12) — criar registry-*.mjs substituindo antigos
- [ ] Fase 4: Comando `agent phase` (TG-13..TG-14) — enum de fases + comando CLI
- [ ] Fase 5: Integração com hooks (TG-15) — modificar .claude/hooks/*.mjs
- [ ] Fase 6: Estratégia "stale" (TG-16..TG-17) — flag `--legacy` + usage-logger.mjs
- [ ] Fase 7: Limpeza (TG-18..TG-19) — deletar módulos e arquivos antigos (após 60 dias)
- [ ] Fase 8: Validação final (TG-20..TG-22) — testes de integração + docs

## Bloqueado 🚫

- 🚫 Fase 5 (hooks) — bloqueado por risco alto, precisa validação das fases anteriores
- 🚫 Fase 7 (limpeza) — bloqueado por 60 dias de compatibilidade

## Dependências

- **Depende de (upstream):** Nenhuma (spec é independente)
- **É dependência de (downstream):** Docs de operações (docs/arquitetura/operacoes/) podem referenciar registry/phases quando implementados

## Como retomar (próximo passo concreto)

1. Orquestrador revisa correções da spec (validação manual)
2. Criar worktree isolada: `prismanage agent sync start registry-phases-f1`
3. Iniciar Fase 1 (TG-01: schema sessions.json)
4. Implementar TG-01..TG-04 (schema do registry)
5. Validar com orquestrador (revisão manual)
6. Commitar e criar PR
7. Após merge, iniciar Fase 2 (migração de dados)

## Verificação

- Spec criada: ✅ 7 arquivos em `docs/especificacoes/registry-phases/`
- Spec revisada: ✅ findings P0/P1/P2 corrigidos
- Decisões tomadas: ✅ D-01..D-10 em decisions.md
- Paths corrigidos: ✅ `packages/cli/src/agent/phase/` (não `src/agent/phase/`)
- Módulos antigos referenciados: ✅ session-registry.mjs, state.mjs, agents-registry.mjs
- Desacoplamento-pragmatico.md citado: ✅ em context.md
- Issue criada: ✅ #436 no milestone 23
- PR criado: ✅ #437

## Riscos e mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|
| Migração perde dados | Baixa | Alto | Backup antes de migrar, validação pós-migração |
| Comandos antigos quebram | Média | Alto | Manter arquivos antigos por 60 dias (compatibilidade) |
| Hooks bloqueiam trabalho | Média | Alto | Rollback rápido (restaurar .mjs antigo) |
| Estratégia "stale" deprecia comando usado | Baixa | Médio | Critério objetivo (<5 usos/mês após 60 dias), decisão humana |
| Phases conflitam com comandos existentes | Média | Médio | `agent phase` é META-COMANDO (atualiza fase), não substitui comandos de sync |
| Atomicidade cross-file | Média | Médio | Design sem atomicidade cross-file (cada arquivo self-contained) |

## Relacionados

- [PRD](prd.md) — contexto, objetivos, solução
- [EARS](ears.md) — 40 requisitos testáveis
- [Tasks](tasks.md) — 22 TGs em 8 fases
- [Decisions](decisions.md) — 10 decisões arquiteturais
- [Context](context.md) — onboarding para agentes
- [Issue #436](https://github.com/matheusmaiberg/prismanage.ai/issues/436)
- [PR #437](https://github.com/matheusmaiberg/prismanage.ai/pull/437)

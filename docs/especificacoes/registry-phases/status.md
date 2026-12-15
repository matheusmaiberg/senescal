---
feature: "registry-phases"
type: status
title: "Registry Consolidado + Agent Phases — Status"
status: in-progress
owner: "Matheus (humano coordenador)"
updated: \"2026-12-14"
created: "2026-08-06"
branch: "feat/issue-436"
prefix: "RP"
issue: "436"
milestone: ""
depends_on: []
required_by: []
aliases: ["registry-phases-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Registry Consolidado + Agent Phases — STATUS (estado vivo)

## TL;DR

Spec revisada e validada pelo orquestrador. Findings P0/P1/P2 dos subagentes (pr-reviewer, analista, spec-planner) foram corrigidos. Decisões arquiteturais tomadas (D-01..D-10). Fase 4 (`agent phase`) entregue via PRs #438–#442 (2026-08-06); migração de dados e módulos `registry-*` ainda pendentes — ver Falta.

**Resumo das decisões:**
- **Arquivos:** `.senescal/registry/` como fonte única (migrar dados existentes, deletar antigos após 60 dias)
- **Módulos:** novos (`registry-*.mjs`) substituem antigos (session-registry.mjs, state.mjs, agents-registry.mjs)
- **Fases:** 11 (discover..review), "done" não é fase, "current"/"next" são meta-comandos
- **Arquitetura:** ISP — módulos segregados por domínio
- **Atomicidade:** design sem atomicidade cross-file (cada arquivo self-contained)
- **Stale:** critérios objetivos ("<5 usos/mês após 60 dias = candidato a deprecar")
- **Validação:** orquestrador revisa manualmente (sem subagentes)
**Reconciliado em 2026-12-14:** plugins `agent phase` em `packages/cli/src/agent/phase/` + `registry-helper.mjs` (TG-12) versionados; schemas/dados do registry vivem em `.senescal/registry/` (gitignored, runtime) e `agents-state.json` ainda não foi migrado. O campo `milestone: "23"` estava errado (#23 é master-fixo, já fechado) e foi limpo — este PRD não tem milestone próprio; a issue é a #436.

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
- [x] Issue #436 criada — https://github.com/matheusmaiberg/senescal/issues/436
- [x] PR #437 criado — https://github.com/matheusmaiberg/senescal/pull/437

## Em progresso 🔄

- [~] Revisão final do orquestrador — validando correções da spec

## Falta ⏳
- [ ] Concluir a Fase 2 — migrar `agents-state.json` para o registry (TG-06)
- [ ] Fase 3 — módulos `registry-sessions/worktrees/agents/milestones.mjs` (TG-08..TG-11)
- [ ] Fase 5 — integração com hooks (TG-15; risco alto, validar antes)
- [ ] Fase 6 — estratégia stale: `--legacy` + `usage-logger.mjs` (TG-16/TG-17)
- [ ] Fase 7 — limpeza após 60 dias de compatibilidade (TG-18/TG-19)
- [ ] Fase 8 — validação final + docs (TG-20..TG-22)

## Bloqueado 🚫

- 🚫 Fase 5 (hooks) — bloqueado por risco alto, precisa validação das fases anteriores
- 🚫 Fase 7 (limpeza) — bloqueado por 60 dias de compatibilidade

## Dependências

- **Depende de (upstream):** Nenhuma (spec é independente)
- **É dependência de (downstream):** Docs de operações (docs/arquitetura/operacoes/) podem referenciar registry/phases quando implementados

## Como retomar (próximo passo concreto)
1. Retomar pela Fase 2/3 (TG-06 e TG-08..TG-11) em worktree isolada (`senescal agent sync start`), ou validar a Fase 5 (hooks) antes se preferir enfrentar o maior risco primeiro.
2. A Fase 7 só começa após 60 dias de compatibilidade da Fase 5.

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
- [Issue #436](https://github.com/matheusmaiberg/senescal/issues/436)
- [PR #437](https://github.com/matheusmaiberg/senescal/pull/437)

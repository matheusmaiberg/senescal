---
feature: "registry-phases"
type: status
title: "Registry Consolidado + Agent Phases — Status"
status: draft
owner: "Matheus (humano coordenador)"
updated: "2026-08-06"
created: "2026-08-06"
branch: "docs/operacoes"
prefix: "RP"
issue: "436"
milestone: "master-fixo/f1"
depends_on: []
required_by: []
aliases: ["registry-phases-status"]
cssclasses: [spec, spec-status]
tags: [spec, status]
---

# Registry Consolidado + Agent Phases — STATUS (estado vivo)

## TL;DR

Spec criada com 7 documentos preenchidos (prd, ears, tasks, decisions, context, status). Issue #436 criada no GitHub. Próximo passo: validar spec com subagentes (pr-reviewer + analista) antes de implementar Fase 1 (schema do registry).

## Feito ✅

- [x] Spec scaffold criada — `docs/especificacoes/registry-phases/`
- [x] PRD preenchido — contexto, objetivos, solução, riscos
- [x] Tasks preenchido — 16 TGs em 6 fases
- [x] EARS preenchido — 30 requisitos testáveis (RP-001..RP-030)
- [x] Decisions preenchido — 7 decisões arquiteturais (D-01..D-07)
- [x] Context preenchido — onboarding para agentes
- [x] Issue #436 criada — https://github.com/matheusmaiberg/prismanage.ai/issues/436

## Em progresso 🔄

- [~] Validação da spec com subagentes — orquestrador · aguardando aprovação humana

## Falta ⏳

- [ ] Fase 1: Schema do Registry (TG-01..TG-04) — aditivo
- [ ] Fase 2: Migração de dados (TG-05..TG-07) — afeta prod
- [ ] Fase 3: Comando agent phase (TG-08..TG-09) — afeta prod
- [ ] Fase 4: Integração com hooks (TG-10..TG-11) — bloqueado (risco alto)
- [ ] Fase 5: Estratégia "stale" (TG-12..TG-13) — aditivo
- [ ] Fase 6: Validação com subagentes (TG-14..TG-16) — aditivo

## Bloqueado 🚫

- 🚫 Fase 4 (hooks) — bloqueado por risco alto, precisa validação das fases anteriores

## Dependências

- **Depende de (upstream):** Nenhuma (spec é independente)
- **É dependência de (downstream):** Docs de operações (docs/arquitetura/operacoes/) podem referenciar registry/phases quando implementados

## Como retomar (próximo passo concreto)

1. Validar spec com subagentes:
   ```bash
   # Spawn pr-reviewer para revisar spec
   Workflow({ name: 'agent-task', args: { task: "Revisar spec registry-phases", context: "docs/especificacoes/registry-phases/" } })
   ```
2. Após aprovação, iniciar Fase 1 (TG-01: schema sessions.json)
3. Criar worktree isolada: `prismanage agent sync start registry-phases-f1`
4. Implementar TG-01..TG-04 (schema do registry)
5. Validar com pr-reviewer + analista
6. Commitar e criar PR

## Verificação

- Spec criada: ✅ 7 arquivos em `docs/especificacoes/registry-phases/`
- Issue criada: ✅ #436 no milestone 23
- Validação: ⏳ aguardando subagentes

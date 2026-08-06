---
feature: "registry-phases"
type: decisions
title: "Registry Consolidado + Agent Phases — Decisões"
updated: "2026-08-06"
created: "2026-08-06"
aliases: ["registry-phases-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# Registry Consolidado + Agent Phases — Decisões (log ADR-lite)

## D-01 — Schema do registry: campos obrigatórios vs opcionais
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Usar schema completo (mínimo + timestamps + links)
- **Contexto / porquê:** Links entre entities são essenciais para radar de colisão e tracking de fases. Timestamps são necessários para debugging e auditoria.
- **Alternativas rejeitadas:** 
  - Opção A (mínimo) — não tem links entre entities, insuficiente para radar
  - Opção C (extensivo com metadata) — over-engineering, pode adicionar depois se necessário
- **Impacto:** RP-001..RP-004, TG-01..TG-04

## D-02 — Comandos "stale": critérios objetivos
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Critério objetivo — "<5 usos/mês após 60 dias = candidato a deprecar". Decisão humana baseada em dados.
- **Contexto / porquê:** Evita building infrastructure to answer a question nobody asked. Critério objetivo remove subjetividade. Janela de 60 dias dá tempo suficiente para observação.
- **Alternativas rejeitadas:**
  - Opção A (remover da spec inicial) — perdemos oportunidade de coletar dados
  - Opção B (deprecar automaticamente) — muito agressivo, decisão deve ser humana
  - Opção C (monitorar sem critério) — não define quando deprecar
- **Impacto:** RP-023..RP-027, TG-16..TG-17

## D-03 — Migração: migrar dados existentes
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Migrar dados existentes (sessions.json, agents-state.json, agents.json) para `.prismanage/registry/`, deletar antigos após 60 dias
- **Contexto / porquê:** Preserva dados existentes, zero perda. 60 dias de compatibilidade dá tempo para usuários migrarem.
- **Alternativas rejeitadas:**
  - Opção B (começar do zero) — perda de dados, necessidade de recriar manualmente
  - Opção C (híbrido — manter ambos) — gera fontes de verdade concorrentes
- **Impacto:** RP-032..RP-035, TG-05..TG-07, TG-19

## D-04 — Compatibilidade: deprecar gradualmente
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Manter arquivos antigos por 60 dias (compatibilidade total), depois deletar
- **Contexto / porquê:** Dá tempo para usuários migrarem para módulos novos. Warning durante 60 dias, depois deleção limpa.
- **Alternativas rejeitadas:**
  - Opção A (deprecar imediatamente) — muito agressivo, quebra usuários
  - Opção B (manter para sempre) — gera dívida técnica, confusão
- **Impacto:** RP-006, RP-035, TG-19

## D-05 — Phases: 11 fases (enum fechado)
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** 11 fases (discover, context, create, validate, start, implement, gates, commit, push, pr, review). "done" NÃO é fase (é estado final). "current" e "next" são meta-comandos, não fases.
- **Contexto / porquê:** Enum fechado e consistente. 11 fases cobrem o ciclo completo de uma task. "done" é estado, não fase — o fluxo termina na fase "review" com verdict "approve". "current"/"next" são meta-comandos que leem/avançam fase, não fases propriamente ditas.
- **Alternativas rejeitadas:**
  - Opção B (12 fases com "done") — "done" é estado, não fase
  - Opção C (13 entradas com current/next) — current/next são meta-comandos
  - Opção D (seguir ciclo-de-vida.md) — fases da spec são mais granulares
- **Impacto:** RP-008..RP-010, RP-020..RP-022, TG-13..TG-14

## D-06 — Estratégia de rollback por fase
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Cada fase tem rollback independente (deletar registry, restaurar .mjs antigo, etc.)
- **Contexto / porquê:** Cada fase é independente. Rollback é simples e rápido. Fail-open: hooks com bug nunca bloqueiam trabalho legítimo.
- **Alternativas rejeitadas:** Nenhuma — rollback é essencial para segurança.
- **Impacto:** Todas as fases, todos os TGs

## D-07 — Validação: orquestrador revisa manualmente
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Orquestrador revisa correções da spec manualmente (sem subagentes)
- **Contexto / porquê:** Spec já foi validada com subagentes (pr-reviewer + analista + spec-planner). Correções são diretas (paths, módulos, schemas). Validação manual é mais rápida.
- **Alternativas rejeitadas:**
  - Opção A (re-validar com subagentes) — adiciona ciclo desnecessário
  - Opção B (pular validação) — alto risco de encontrar problemas durante implementação
- **Impacto:** TG-20

## D-08 — Arquitetura: módulos segregados (ISP)
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Um módulo por domínio (`registry-sessions.mjs`, `registry-worktrees.mjs`, `registry-agents.mjs`, `registry-milestones.mjs`). Cada um com Port (typedef JSDoc) + Adapter (JSON-file) + Factory function. Não há god-module.
- **Contexto / porquê:** Segue padrão existente (session-registry.mjs, state.mjs, agents-registry.mjs já praticam ISP). God-module viola ISP, cria acoplamento, diverge do padrão do codebase.
- **Alternativas rejeitadas:**
  - Opção A (god-module `src/lib/registry.mjs`) — viola ISP
  - Opção B (híbrido: facade + helpers) — pode ficar confuso
- **Impacto:** RP-036..RP-040, TG-08..TG-12

## D-09 — Atomicidade: design sem atomicidade cross-file
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Cada arquivo é self-contained, sem joins entre arquivos. Write atômico por arquivo (tmp+rename+lock). Comandos leem múltiplos arquivos mas não exigem consistência cross-file.
- **Contexto / porquê:** Simplifica implementação. Aceita inconsistência transitória entre arquivos (documentar que são independentes). Evita complexidade de transação multi-arquivo.
- **Alternativas rejeitadas:**
  - Opção A (write-atômico por arquivo com inconsistência transitória) — mesma decisão
  - Opção B (consolidar em 1 arquivo único) — perde modularidade, lock contention alta
- **Impacto:** RP-005, TG-01..TG-04

## D-10 — Módulos: novos substituem antigos
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Criar módulos NOVOS (`registry-sessions.mjs`, `registry-worktrees.mjs`, `registry-agents.mjs`, `registry-milestones.mjs`) que SUBSTITUEM os antigos (session-registry.mjs, state.mjs, agents-registry.mjs). Deletar antigos após 60 dias.
- **Contexto / porquê:** Consolidar TUDO no registry novo (decisão do usuário). Módulos antigos são deletados, não estendidos. Fonte única de verdade em `.prismanage/registry/`.
- **Alternativas rejeitadas:**
  - Opção A (extender módulos antigos) — não consolida no registry novo
  - Opção B (manter módulos antigos e novos paralelos) — gera fontes de verdade concorrentes
- **Impacto:** RP-036..RP-040, TG-08..TG-12, TG-18

---

**Próxima revisão:** após Fase 1 (schema) ser implementada e validada.

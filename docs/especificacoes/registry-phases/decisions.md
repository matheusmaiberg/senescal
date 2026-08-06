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
- **Status:** pendente
- **Decisão:** Usar schema completo (mínimo + timestamps + links)
- **Contexto / porquê:** Links entre entities são essenciais para radar de colisão e tracking de fases. Timestamps são necessários para debugging e auditoria.
- **Alternativas rejeitadas:** 
  - Opção A (mínimo) — não tem links entre entities, insuficiente para radar
  - Opção C (extensivo com metadata) — over-engineering, pode adicionar depois se necessário
- **Impacto:** RP-001..RP-004, TG-01..TG-04

## D-02 — Comandos "stale": quais marcar?
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** pendente
- **Decisão:** Estratégia híbrida — marcar comandos de agent sync e github sync separadamente, monitorar por 2 semanas
- **Contexto / porquê:** Alguns comandos podem ter casos de uso específicos que agent phase não cobre. Melhor monitorar antes de deprecar.
- **Alternativas rejeitadas:**
  - Opção A (conservador) — pode não capturar todos os candidatos
  - Opção B (agressivo) — pode deprecar comandos úteis
- **Impacto:** RP-023..RP-024, TG-12..TG-13

## D-03 — Migração: migrar dados existentes ou começar do zero?
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** pendente
- **Decisão:** Migrar dados existentes (agents.json → registry/agents.json)
- **Contexto / porquê:** Preserva dados existentes, zero perda. Personas são estáticas, migrar é mais seguro que recriar.
- **Alternativas rejeitadas:**
  - Opção B (começar do zero) — perda de dados, necessidade de recriar manualmente
  - Opção C (híbrido) — mais complexo, sem benefício claro
- **Impacto:** RP-013..RP-015, TG-05

## D-04 — Compatibilidade: manter comandos antigos para sempre ou deprecar?
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** pendente
- **Decisão:** Deprecar gradualmente — warning por 1 mês, depois deprecar
- **Contexto / porquê:** Dá tempo para usuários migrarem para agent phase. Warning é menos agressivo que deprecar direto.
- **Alternativas rejeitadas:**
  - Opção A (deprecar após 2 semanas) — muito agressivo, usuários não têm tempo de migrar
  - Opção B (manter para sempre) — gera dívida técnica, confusão
- **Impacto:** RP-030, TG-12..TG-13

## D-05 — Phases: as 11 fases estão corretas?
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** pendente
- **Decisão:** Manter as 11 fases (mapeamento 1:1 com ciclo-de-vida.md)
- **Contexto / porquê:** Consolidar ou expandir pode confundir usuários. Manter 1:1 é mais claro.
- **Alternativas rejeitadas:**
  - Opção B (consolidar) — pode perder granularidade
  - Opção C (expandir) — pode adicionar complexidade desnecessária
- **Impacto:** RP-022..RP-032, TG-08

## D-06 — Estratégia de rollback por fase
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Cada fase tem rollback independente (deletar registry, restaurar config.json, etc.)
- **Contexto / porquê:** Cada fase é independente. Rollback é simples e rápido.
- **Alternativas rejeitadas:** Nenhuma — rollback é essencial para segurança.
- **Impacto:** Todas as fases, todos os TGs

## D-07 — Validação com subagentes
- **Data:** 2026-08-06
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** Usar pr-reviewer, analista e qa-bot para validar cada fase
- **Contexto / porquê:** Subagentes são read-only (não modificam código), então risco é baixo. Validação paralela é mais rápida.
- **Alternativas rejeitadas:** Nenhuma — validação é essencial para segurança.
- **Impacto:** TG-14..TG-16

---

**Próxima revisão:** após Fase 1 (schema) ser implementada e validada.

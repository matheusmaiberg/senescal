---
feature: "{feature}"
type: prd
title: "{title} — PRD"
status: draft        # draft | not-started | in-progress | blocked | shipped | done
owner: "{owner}"     # decisor de produto/negócio
updated: "{updated}" # YYYY-MM-DD (última edição)
created: "{created}" # YYYY-MM-DD (não muda; idade real da spec p/ Dataview)
scope: ""            # ex.: app/src/lib/... + app/functions/api/...
aliases: ["{feature}-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — {title}

> **Template.** O PRD responde **o quê** e **por quê** (intenção de produto). Quando o
> contrato vira código, o **código é a fonte de verdade** — marque isso para evitar drift.
> `status`/`owner`/`scope` vivem no **frontmatter** acima. Apague esta citação ao preencher.

## 1. Problema e contexto
<!-- Qual dor real? Quem sente? Por que agora? Ancorar no estado atual do código/negócio. -->

## 2. Objetivos e não-objetivos
<!-- Objetivos com critério de sucesso mensurável. Não-objetivos explícitos (⛔) evitam scope creep. -->

## 3. Estado atual (factual, com base no código)
<!-- O que já existe HOJE (com caminhos de arquivo). Seja honesto sobre gaps. -->

## 4. Solução proposta
<!-- Arquitetura. Se houver padrão a espelhar no repo (ex.: factory PaymentGateway), diga. -->

## 5. Requisitos
<!-- Funcionais e não-funcionais (perf, segurança, LGPD, i18n). Os numerados/testáveis vão no ears.md. -->

## 6. Decisões pendentes (💬)
<!-- O que precisa de input do dono/negócio antes de implementar. Linkar para decisions.md quando resolvido. -->

## 7. Fases de entrega
<!-- Sequência incremental. Marcar o que afeta produção e o que é additivo/seguro. -->

## 8. Riscos e mitigações
<!-- Tabela risco → mitigação. -->

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md) · [runbook.md](runbook.md)

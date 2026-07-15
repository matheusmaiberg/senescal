---
feature: "sync-fluxo-fixes"
type: context
title: "Sync Fluxo Fixes — Contexto"
updated: "2026-07-15" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
aliases: ["sync-fluxo-fixes-context"]
cssclasses: [spec, spec-context]
tags: [spec, context]
---

# Sync Fluxo Fixes — Contexto para o agente (onboarding)

> **Template.** O que um agente (ou subagente de workflow) precisa saber **antes de tocar o código** —
> para ramar rápido e não violar convenção. Isto encolhe os prompts: aponte para este arquivo
> em vez de repetir tudo. Apague esta citação ao preencher.

## Leia primeiro (na ordem)
<!-- Arquivos-chave de CÓDIGO e DOC. Caminhos clicáveis. -->
1. `<doc ou código>` — <por que importa>
2. `<...>`

## Padrão a espelhar
<!-- Existe um padrão já no repo que esta feature copia? Ex.: factory PaymentGateway/GatewayRegistry. -->

## Glossário do domínio
<!-- Termos que confundem. Ex.: "apto-N (unidade física) ≠ quarto-NN (slug de página)". -->
- **<termo>** — <definição curta>

## Invariantes inquebráveis
- <ex.: preço é sempre recalculado no servidor; nunca confiar no valor do cliente>
- <ex.: nesta fase, zero mudança de comportamento — só refatoração>
- <ex.: respostas públicas nunca expõem PII (cpf/telefone)>

## Do / Don't
- ✅ <fazer>
- ❌ <não fazer>

## Comandos úteis
- Typecheck: `cd app && pnpm exec tsc -b`
- Testes da feature: `cd app && pnpm exec vitest run <path>`

## Links externos
<!-- API docs, specs externas, dashboards, tickets. Ex.: schema OpenAPI do fornecedor, painel do gateway. -->
- <título> — <url>

## Fonte de verdade
<!-- Onde mora a verdade quando doc e código divergem. Ex.: "o contrato vive em
     app/src/lib/.../X.ts; este doc é intenção." -->

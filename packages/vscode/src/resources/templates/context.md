---
feature: ""          # slug da feature
type: context
title: ""            # ex.: "Beds24 — Contexto"
updated: ""          # YYYY-MM-DD
tags: [spec, context]
---

# <Nome da Feature> — Contexto para o agente (onboarding)

> **Template.** O que um agente (ou subagente de workflow) precisa saber **antes de tocar o código** —
> para ramar rápido e não violar convenção. Isto encolhe os prompts: aponte para este arquivo
> em vez de repetir tudo. Apague esta citação ao preencher.

## Leia primeiro (na ordem)
<!-- Arquivos-chave de CÓDIGO e DOC. Caminhos clicáveis. -->
1. `<doc ou código>` — <por que importa>
2. `<...>`

## Padrão a espelhar
<!-- Existe um padrão já no repo que esta feature copia? Ex.: factory BookingEngine/EngineRegistry. -->

## Glossário do domínio
<!-- Termos que confundem. Ex.: "tenant (pousada) ≠ propriedade (unidade física)". -->
- **<termo>** — <definição curta>

## Invariantes inquebráveis
- <ex.: preço é sempre recalculado no servidor; nunca confiar no valor do cliente>
- <ex.: tenant_id sempre presente em toda query — nunca vazar dados entre pousadas>
- <ex.: respostas públicas nunca expõem PII (cpf/telefone)>

## Do / Don't
- ✅ <fazer>
- ❌ <não fazer>

## Comandos úteis
- Typecheck: `<ex.: pnpm exec tsc -b>`
- Dev local: `<ex.: pnpm dev>`
- Deploy: `<ex.: pnpm deploy>`

## Links externos
<!-- API docs, specs externas, dashboards, tickets. -->
- <título> — <url>

## Fonte de verdade
<!-- Onde mora a verdade quando doc e código divergem. -->

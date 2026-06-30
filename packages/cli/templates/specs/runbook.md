---
feature: "{feature}"
type: runbook
title: "{title} — Runbook"
updated: "{updated}" # YYYY-MM-DD (última edição)
created: "{created}" # YYYY-MM-DD (não muda)
aliases: ["{feature}-runbook"]
cssclasses: [spec, spec-runbook, ops]
tags: [spec, runbook, ops]
---

# {title} — Runbook (deploy & operação)

> **Template — OPCIONAL.** Só para features que fazem deploy, usam feature-flag, bindings,
> secrets, crons ou qualquer infra. Feature de lógica pura pode pular este arquivo.
> Modelos no repo: `rooms/SEED-RUNBOOK.md`, `prerender/STATUS.md`. Apague esta citação ao preencher.

## Variáveis de ambiente
<!-- Marque SECRET (vai no dashboard / secret manager, NUNCA no git) vs var pública. -->
| Variável | Secret? | Onde | Descrição |
|---|---|---|---|
| `<NOME>` | sim/não | dashboard / `wrangler.toml [vars]` | <para quê> |

## Bindings
- `<BINDING>` → <recurso> (`<id ou nome>`)

## Feature flag / ativação
<!-- Como liga/desliga, com o DEFAULT seguro e o kill switch. Ex.: BOOKING_ENGINE=pocketbase (default) | beds24. -->

## Deploy
<!-- Passos para subir. Quem é a FONTE DE VERDADE da config (dashboard vs wrangler.toml). -->

## Rollback
<!-- Como reverter rápido e seguro. -->

## Monitoramento / alertas
<!-- O que observar, onde (logs/dashboards), quem responde fora de horário. -->

## Como reativar / desligar
<!-- Se a feature fica OFF por padrão, os passos exatos para ligar com segurança. -->

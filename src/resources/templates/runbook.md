---
feature: ""          # slug da feature
type: runbook
title: ""            # ex.: "Beds24 — Runbook"
updated: ""          # YYYY-MM-DD
tags: [spec, runbook, ops]
---

# <Nome da Feature> — Runbook (deploy & operação)

> **Template — OPCIONAL.** Só para features que fazem deploy, usam feature-flag, bindings,
> secrets, crons ou qualquer infra. Feature de lógica pura pode pular este arquivo.
> Apague esta citação ao preencher.

## Variáveis de ambiente
| Variável | Secret? | Onde | Descrição |
|---|---|---|---|
| `<NOME>` | sim/não | dashboard / `wrangler.toml [vars]` | <para quê> |

## Bindings
- `DB` → D1 `pernoit`
- `BUCKET` → R2 `pernoit`

## Feature flag / ativação
<!-- Como liga/desliga, com o DEFAULT seguro e o kill switch. -->

## Deploy
```bash
pnpm deploy
```

## Rollback
<!-- Como reverter rápido e seguro. -->

## Monitoramento / alertas
<!-- O que observar, onde (logs/dashboards), quem responde fora de horário. -->

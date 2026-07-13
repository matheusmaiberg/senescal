---
feature: "context-layer"
type: decisions
title: "Context Layer — Decisões"
updated: "2026-07-13" # YYYY-MM-DD (última edição)
created: "2026-07-13" # YYYY-MM-DD (não muda)
aliases: ["context-layer-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# Context Layer — Decisões (log ADR-lite)

> **Template.** Registro do **porquê**. Toda decisão não-óbvia entra aqui — assim agentes
> não re-litigam nem se contradizem. Append-only: não apague; marque como `revisada` e
> adicione a nova. Mantenha a mais recente no topo. Apague esta citação ao preencher.

## D-01 — <título curto da decisão>
- **Data:** <YYYY-MM-DD>
- **Tipo:** técnica | dono/negócio
- **Status:** aceita | revisada por D-NN | pendente
- **Decisão:** <o que foi decidido, em uma frase>
- **Contexto / porquê:** <o problema e a razão da escolha>
- **Alternativas rejeitadas:** <opção A — por que não; opção B — por que não>
- **Impacto:** <arquivos/EARS/tasks afetados>

<!--
Decisões que MERECEM registro (só ilustra o tipo — não invente):
- escolha de mecanismo (ex.: idempotência via KV vs tabela UNIQUE)
- ordem/gate entre features (ex.: refactor X é gate de Y)
- nome de contrato/flag (ex.: env categórica vs booleana)
- default seguro enquanto uma decisão do dono não chega
-->

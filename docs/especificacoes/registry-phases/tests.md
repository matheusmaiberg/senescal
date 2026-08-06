---
feature: "registry-phases"
type: tests
title: "Registry Consolidado + Agent Phases — Testes"
updated: "2026-08-06" # YYYY-MM-DD (última edição)
created: "2026-08-06" # YYYY-MM-DD (não muda)
aliases: ["registry-phases-tests"]
cssclasses: [spec, spec-tests]
tags: [spec, tests]
---

# Testes — Registry Consolidado + Agent Phases

> **Template.** Estratégia de teste da feature: o que é coberto, em que nível
> e o que está explicitamente fora de escopo. Derive de [ears.md](ears.md) —
> cada requisito `<PREFIX>-NNN` deveria ter ao menos um teste associado.
> Apague esta citação ao preencher.

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [tasks.md](tasks.md)

## Estratégia

<!-- Qual abordagem predomina: unitários, integração, e2e, manual? Por quê? -->

## Cobertura por requisito

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| <PREFIX>-001 | unit / integration / e2e | `<path>` | `[ ]` / `[x]` |

## Comandos

```bash
# Todos os testes da feature
pnpm exec vitest run <path>

# Typecheck
cd app && pnpm exec tsc -b
```

## Fora de escopo (explícito)

<!-- O que foi conscientemente NÃO testado e por quê (custo/benefício, responsabilidade externa, etc.) -->
- <ex.: integração real com gateway de pagamento — coberta por sandbox manual no runbook>

## Gaps conhecidos

<!-- Testes que deveriam existir mas ainda não existem. -->
- [ ] <o que falta>

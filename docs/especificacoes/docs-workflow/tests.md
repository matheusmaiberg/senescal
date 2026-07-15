---
feature: "docs-workflow"
type: tests
title: "Docs Workflow — Testes"
updated: "2026-07-15"
created: "2026-07-15"
aliases: ["docs-workflow-tests"]
cssclasses: [spec, spec-tests]
tags: [spec, tests]
---

# Testes — Docs Workflow

> **Template.** Estratégia de teste da feature: o que é coberto, em que nível
> e o que está explicitamente fora de escopo. Derive de [ears.md](ears.md) —
> cada requisito `<PREFIX>-NNN` deveria ter ao menos um teste associado.
> Apague esta citação ao preencher.

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [tasks.md](tasks.md)

## Estratégia

A feature é majoritariamente CLI/orquestração, então a estratégia predominante é **testes de unidade + testes de integração do fluxo de comandos**. Plugins devem ser testados isoladamente com mocks de filesystem, git e GitHub CLI. O fluxo ponta-a-ponta (pre-commit → PR → merge) é validado manualmente em uma branch de teste.

## Cobertura por requisito

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| DOC-001 | unit | `packages/cli/__tests__/docs-check-conventions.test.mjs` | `[ ]` |
| DOC-002 | integration | `packages/cli/__tests__/hooks-pre-commit.test.mjs` | `[ ]` |
| DOC-004 | integration | `packages/cli/__tests__/hooks-pre-push.test.mjs` | `[ ]` |
| DOC-005..DOC-007 | integration | `packages/cli/__tests__/agent-sync-start.test.mjs` | `[ ]` |
| DOC-009 | integration | `packages/cli/__tests__/issues-from-spec.test.mjs` | `[ ]` |
| DOC-010 | unit | `packages/cli/__tests__/spec-to-pr.test.mjs` | `[ ]` |
| DOC-012 | integration | `packages/cli/__tests__/agent-sync-finish.test.mjs` | `[ ]` |
| DOC-014 | manual / CI | `.github/workflows/docs-gate.yml` | `[ ]` |
| DOC-016 | unit | `packages/cli/__tests__/frontmatter.test.mjs` | `[ ]` |
| DOC-017 | unit | `packages/cli/__tests__/spec-reader.test.mjs` | `[ ]` |

## Comandos

```bash
# Testes unitários do CLI
pnpm --filter cli test

# Typecheck
pnpm --filter cli exec tsc -b

# Validação manual do workflow em branch de teste
prismanage agent sync start docs-workflow-test --feature docs-workflow-test --owner "Matheus Maiberg" --prefix TST
```

## Fora de escopo (explícito)

- Testes de integração real com GitHub Projects em conta de produção — cobertos por dry-run e mocks.
- Testes de performance do pre-commit — assumido que gates rápidos (< 500ms) não impactam DX.

## Gaps conhecidos

- [ ] Não há suite de testes existente para hooks (`pre-commit.cjs`, `pre-push.cjs`); provavelmente será necessário extrair funções puras testáveis.
- [ ] Testes de `github sync done` exigem mock de GraphQL/REST do GitHub.

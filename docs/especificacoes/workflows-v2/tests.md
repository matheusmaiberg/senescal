---
feature: "workflows-v2"
type: tests
title: "Workflows determinísticos v2 — Testes"
updated: "2026-08-02"
created: "2026-08-01"
aliases: ["workflows-v2-tests"]
cssclasses: [spec, spec-tests]
tags: [spec, tests]
---

# Testes — Workflows determinísticos v2

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [tasks.md](tasks.md)

## Estratégia

A lib é JS puro (não TypeScript) — os testes são `node --test` (test runner
nativo do Node), sem framework externo. Snapshot tests são o principal
mecanismo de regressão: qualquer mudança acidental no output de uma
instruction ou schema quebra o snapshot.

**Abordagem:**
- **Unit:** cada módulo da lib tem sua suíte (instructions, schemas, parsers,
  template)
- **Snapshot:** instructions renderizadas são comparadas contra snapshots
  gravados em `__tests__/lib/snapshots.mjs`
- **Integração:** os workflows (agent-task, prismanage-task, etc.) são
  testados via o workflow completo com `--dry-run` quando aplicável

## Cobertura por requisito

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| WFV2-001..003 | unit | `__tests__/schemas.test.mjs` | `[x]` |
| WFV2-004 | snapshot | `__tests__/instructions.test.mjs` | `[x]` |
| WFV2-005..007 | unit | `__tests__/instructions.test.mjs` | `[x]` |
| WFV2-008 | unit | `__tests__/instructions.test.mjs` (throw on missing required) | `[x]` |
| WFV2-009 | unit | `__tests__/instructions.test.mjs` (dotted keys, arrays) | `[x]` |
| WFV2-010 | unit | `__tests__/template.test.mjs` | `[x]` |
| WFV2-011..012 | snapshot | `__tests__/instructions.test.mjs` | `[x]` |
| WFV2-013..014 | unit | (a criar na F3) | `[ ]` |
| WFV2-015..016 | unit | (a criar na F4) | `[ ]` |
| WFV2-017 | integration | (a criar na F5) | `[ ]` |

## Comandos

```bash
# Todos os testes da lib
cd .claude/workflows && node --test __tests__/

# Um arquivo específico
cd .claude/workflows && node --test __tests__/instructions.test.mjs

# Regenerar snapshots (só se mudar instruction INTENCIONALMENTE)
cd .claude/workflows && node --test __tests__/ --test-update-snapshots
```

## Fora de escopo (explícito)

- **Testes dos workflows em produção** (agent-task rodando de verdade): o
  prismanage é um CLI, não uma API. Os workflows são orquestradores que
  chamam o Agent SDK + CLI prismanage — testá-los "de verdade" exigiria
  mockar o SDK, o que não vale o custo. A estratégia é: snapshot tests da
  lib + review manual do diff.
- **Testes E2E com agentes reais:** inviável em CI (requer API key, consome
  tokens). Coberto por revisão manual dos PRs.

## Gaps conhecidos

- [ ] Testes de `resolvePersona()` (F3 — ainda não implementada)
- [ ] Testes de `compose()` (F4 — ainda não implementada)
- [ ] Script de validação cross-repo (F5 — ainda não implementado)
- [ ] Snapshot de `pr-reviewer-publish.md` (instrução nova, verificar snapshot)

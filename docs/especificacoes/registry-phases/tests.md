---
feature: "registry-phases"
type: tests
title: "Registry Consolidado + Agent Phases — Estratégia de Testes"
status: draft
updated: "2026-08-06"
created: "2026-08-06"
aliases: ["registry-phases-tests"]
cssclasses: [spec, spec-tests]
tags: [spec, tests]
---

# Estratégia de Testes — Registry Consolidado + Agent Phases

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [tasks.md](tasks.md)

## Abordagem

**Validação manual pelo orquestrador** (decisão D-07). A spec já foi validada com subagentes (pr-reviewer, analista, spec-planner) e os findings P0/P1/P2 foram corrigidos. O orquestrador revisa as correções manualmente antes de implementar.

**Testes automatizados** serão criados durante a implementação (Wave 1 de cada TG). Cada TG começa com testes que falham, depois implementação até verde.

## Comandos de teste

```bash
# Typecheck
cd packages/cli && pnpm exec tsc -b

# Testes unitários (por módulo)
cd packages/cli && pnpm exec vitest run src/agent/phase/registry-sessions.test.mjs
cd packages/cli && pnpm exec vitest run src/agent/phase/registry-worktrees.test.mjs
cd packages/cli && pnpm exec vitest run src/agent/phase/registry-agents.test.mjs
cd packages/cli && pnpm exec vitest run src/agent/phase/registry-milestones.test.mjs
cd packages/cli && pnpm exec vitest run src/agent/phase/phase.test.mjs

# Testes de integração
cd packages/cli && pnpm exec vitest run

# Validar registry
cat .prismanage/registry/sessions.json | jq .
cat .prismanage/registry/worktrees.json | jq .
cat .prismanage/registry/agents.json | jq .
cat .prismanage/registry/milestones.json | jq .
```

## Cobertura por requisito

### Registry (schema)

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-001 | unit | `registry-sessions.test.mjs` | `[ ]` |
| RP-002 | unit | `registry-worktrees.test.mjs` | `[ ]` |
| RP-003 | unit | `registry-agents.test.mjs` | `[ ]` |
| RP-004 | unit | `registry-milestones.test.mjs` | `[ ]` |
| RP-005 | unit + stress | `registry-sessions.test.mjs` | `[ ]` |
| RP-006 | integration | `migration.test.mjs` | `[ ]` |

### Sessões e fases

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-007 | unit | `registry-sessions.test.mjs` | `[ ]` |
| RP-008 | unit | `phase.test.mjs` | `[ ]` |
| RP-009 | unit | `phase.test.mjs` | `[ ]` |
| RP-010 | unit | `phase.test.mjs` | `[ ]` |

### Worktrees

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-011 | unit | `registry-worktrees.test.mjs` | `[ ]` |
| RP-012 | unit | `registry-worktrees.test.mjs` | `[ ]` |

### Agents

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-013 | unit | `registry-agents.test.mjs` | `[ ]` |
| RP-014 | unit | `registry-agents.test.mjs` | `[ ]` |

### Hooks contextuais

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-015 | integration | `hooks.test.mjs` | `[ ]` |

### Estado inicial

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-016 | unit | `registry-sessions.test.mjs` | `[ ]` |
| RP-017 | unit | `registry-worktrees.test.mjs` | `[ ]` |
| RP-018 | unit | `registry-agents.test.mjs` | `[ ]` |
| RP-019 | unit | `registry-milestones.test.mjs` | `[ ]` |

### Sugestões de próximos comandos

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-020 | unit | `phase.test.mjs` | `[ ]` |
| RP-021 | unit | `phase.test.mjs` | `[ ]` |
| RP-022 | unit | `phase.test.mjs` | `[ ]` |

### Estratégia "stale"

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-023 | unit | `usage-logger.test.mjs` | `[ ]` |
| RP-024 | unit | `usage-logger.test.mjs` | `[ ]` |
| RP-025 | unit | `registry-sessions.test.mjs` | `[ ]` |
| RP-026 | unit | `usage-logger.test.mjs` | `[ ]` |
| RP-027 | unit | `usage-logger.test.mjs` | `[ ]` |

### Atualização de estado

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-028 | unit | `registry-sessions.test.mjs` | `[ ]` |
| RP-029 | unit | `registry-worktrees.test.mjs` | `[ ]` |
| RP-030 | unit | `registry-agents.test.mjs` | `[ ]` |
| RP-031 | unit | `registry-milestones.test.mjs` | `[ ]` |

### Migração e compatibilidade

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-032 | integration | `migration.test.mjs` | `[ ]` |
| RP-033 | integration | `migration.test.mjs` | `[ ]` |
| RP-034 | integration | `migration.test.mjs` | `[ ]` |
| RP-035 | integration | `migration.test.mjs` | `[ ]` |

### Módulos novos

| Requisito | Tipo | Arquivo de teste | Status |
|---|---|---|---|
| RP-036 | unit | `registry-sessions.test.mjs` | `[ ]` |
| RP-037 | unit | `registry-worktrees.test.mjs` | `[ ]` |
| RP-038 | unit | `registry-agents.test.mjs` | `[ ]` |
| RP-039 | unit | `registry-milestones.test.mjs` | `[ ]` |
| RP-040 | integration | `migration.test.mjs` | `[ ]` |

## Fora de escopo (explícito)

- **Testes de stress (RP-005):** testar 100 escritas concorrentes + kill -9 requer setup especial (múltiplos processos). Pode ser feito como teste manual.
- **Testes de hooks (RP-015):** requer mock de hooks do Claude Code. Pode ser feito como teste de integração manual.

## Gaps conhecidos

- [ ] Testes de migração (RP-032..RP-035) requerem dados reais de `.prismanage/sessions.json`, `agents-state.json`, `agents.json`. Usar dados do repositório como fixture.

## Critérios de aceite globais

- ✅ `tsc --noEmit` passa (zero erros de tipo)
- ✅ `pnpm exec vitest run` passa (zero testes falhando)
- ✅ Comandos antigos continuam funcionando (compatibilidade 60 dias)
- ✅ Registry criado em `.prismanage/registry/` com 4 arquivos JSON
- ✅ Módulos novos funcionando (registry-*.mjs)
- ✅ Zero imports quebrados para módulos antigos (após 60 dias)

---

**Próximo passo:** Orquestrador revisa correções da spec (validação manual). Após aprovação, iniciar TG-01 com Wave 1 (testes de schema sessions.json).

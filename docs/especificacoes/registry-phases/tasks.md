---
feature: "registry-phases"
type: tasks
title: "Registry Consolidado + Agent Phases — Tasks"
status: draft
updated: "2026-08-06"
created: "2026-08-06"
prefix: "RP"
aliases: ["registry-phases-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---

# Tasks — Registry Consolidado + Agent Phases

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md) · [decisions.md](decisions.md)

## Modelo de execução — waves por grupo de tarefa

Cada **TG** passa por 3 waves antes do próximo começar:
1. **Wave 1 — Teste:** escreve os testes a partir do EARS; devem falhar (impl ausente).
2. **Wave 2 — Implementação:** lê os testes + spec, implementa, roda `tsc -b` + testes até verde.
3. **Wave 3 — Revisão:** orquestrador revisa o diff do grupo; corrige bloqueadores e re-roda.

> **Commits semânticos graduais:** um commit por TG após a Wave 3 passar. Atualize o [status.md](status.md) a cada TG.

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## Pré-requisitos

- [x] Spec validada com subagentes (pr-reviewer + analista + spec-planner)
- [x] Decisões arquiteturais tomadas (D-01..D-10 em decisions.md)
- [x] Paths corrigidos para `packages/cli/src/agent/phase/`
- [x] Estratégia de migração definida (migrar dados, deletar antigos após 60 dias)

## FASE 1 — Schema do Registry (baixo risco)

### TG-01 — Criar schema sessions.json  ·  EARS: RP-001, RP-005, RP-016
**Arquivos:** `.prismanage/registry/sessions.json`
- [ ] **Test:** schema validation (JSON Schema), first-run cria arquivo vazio
- [ ] **Impl:** criar arquivo com schema (version: 1, sessions: {}, estrutura de SessionRecord)
- [ ] **Review:** schema correto? Campos obrigatórios vs opcionais? Write atômico (tmp+rename+lock)?

### TG-02 — Criar schema worktrees.json  ·  EARS: RP-002, RP-017
**Arquivos:** `.prismanage/registry/worktrees.json`
- [ ] **Test:** schema validation, first-run cria arquivo vazio
- [ ] **Impl:** criar arquivo com schema (version: 1, worktrees: {}, estrutura de WorktreeRecord)
- [ ] **Review:** status enum correto? Link para session funciona?

### TG-03 — Criar schema agents.json  ·  EARS: RP-003, RP-018
**Arquivos:** `.prismanage/registry/agents.json`
- [ ] **Test:** schema validation, first-run cria arquivo vazio
- [ ] **Impl:** criar arquivo com schema (version: 1, agents: {}, personas: {})
- [ ] **Review:** personas existentes preservadas? Agents ativos linkados a sessions?

### TG-04 — Criar schema milestones.json  ·  EARS: RP-004, RP-019
**Arquivos:** `.prismanage/registry/milestones.json`
- [ ] **Test:** schema validation, first-run cria arquivo vazio
- [ ] **Impl:** criar arquivo com schema (version: 1, milestones: {}, estrutura de MilestoneRecord)
- [ ] **Review:** fases trackeadas corretamente? Link para sessions funciona?

---

## FASE 2 — Migração de dados (risco médio)

### TG-05 — Migrar sessions.json para registry  ·  EARS: RP-032, RP-035
**Arquivos:** `.prismanage/sessions.json`, `.prismanage/registry/sessions.json`, `packages/cli/src/agent/phase/migrate.mjs`
- [ ] **Test:** migração não perde dados, campos phase/type/links defaults
- [ ] **Impl:** ler sessions.json antigo, criar registry/sessions.json com defaults (phase: "discover", type: "issue")
- [ ] **Review:** dados preservados? Comandos antigos continuam funcionando (60 dias)?

### TG-06 — Migrar agents-state.json para registry  ·  EARS: RP-033, RP-035
**Arquivos:** `.prismanage/agents-state.json`, `.prismanage/registry/agents.json`, `packages/cli/src/agent/phase/migrate.mjs`
- [ ] **Test:** migração não perde dados, personas preservadas
- [ ] **Impl:** ler agents-state.json antigo, criar registry/agents.json com agents ativos
- [ ] **Review:** dados preservados? Comandos antigos continuam funcionando?

### TG-07 — Migrar agents.json (personas) para registry  ·  EARS: RP-034, RP-035
**Arquivos:** `.prismanage/agents.json`, `.prismanage/registry/agents.json`, `packages/cli/src/agent/phase/migrate.mjs`
- [ ] **Test:** migração não perde personas, fallback para config.json preservado
- [ ] **Impl:** ler agents.json antigo (campo personas), criar registry/agents.json (campo personas)
- [ ] **Review:** personas preservadas? Fallback para config.json ainda funciona?

---

## FASE 3 — Módulos novos (risco médio-alto)

### TG-08 — Criar registry-sessions.mjs (substitui session-registry.mjs)  ·  EARS: RP-036, RP-001, RP-005
**Arquivos:** `packages/cli/src/agent/phase/registry-sessions.mjs`
- [ ] **Test:** Port `SessionRegistry` (register/list/isActive/remove), Adapter JSON-file, write atômico
- [ ] **Impl:** criar módulo com Port (typedef JSDoc) + Adapter (JsonFileSessionRegistry) + Factory function
- [ ] **Review:** ISP (módulo segregado)? Ports & adapters correto? Substitui session-registry.mjs?

### TG-09 — Criar registry-worktrees.mjs (novo)  ·  EARS: RP-037, RP-002, RP-011, RP-012
**Arquivos:** `packages/cli/src/agent/phase/registry-worktrees.mjs`
- [ ] **Test:** Port `WorktreeRegistry` (create/update/list/remove), Adapter JSON-file, integração com git worktree
- [ ] **Impl:** criar módulo com Port + Adapter + Factory function
- [ ] **Review:** ISP? Ports & adapters? Integra com git worktree list?

### TG-10 — Criar registry-agents.mjs (substitui state.mjs + agents-registry.mjs)  ·  EARS: RP-038, RP-003, RP-013, RP-014
**Arquivos:** `packages/cli/src/agent/phase/registry-agents.mjs`
- [ ] **Test:** Port `AgentRegistry` (register/update/list/remove/personas), Adapter JSON-file, fallback para config.json
- [ ] **Impl:** criar módulo com Port + Adapter + Factory function (consolida state.mjs + agents-registry.mjs)
- [ ] **Review:** ISP? Substitui os dois módulos antigos? Personas preservadas?

### TG-11 — Criar registry-milestones.mjs (novo)  ·  EARS: RP-039, RP-004, RP-031
**Arquivos:** `packages/cli/src/agent/phase/registry-milestones.mjs`
- [ ] **Test:** Port `MilestoneRegistry` (create/update/list/trackPhase), Adapter JSON-file
- [ ] **Impl:** criar módulo com Port + Adapter + Factory function
- [ ] **Review:** ISP? Ports & adapters? Tracking de fases funciona?

### TG-12 — Criar registry-helper.mjs (leitura lazy para hooks)  ·  EARS: RP-015
**Arquivos:** `packages/cli/src/agent/phase/registry-helper.mjs`
- [ ] **Test:** leitura lazy de registry, performance < 100ms, fallback se registry não existe
- [ ] **Impl:** helper lê registry (sessions.json) e retorna fase atual + próximo comando
- [ ] **Review:** performance ok? Fallback funciona? Hooks podem consumir?

---

## FASE 4 — Comando `agent phase` (risco médio-alto)

### TG-13 — Criar phase.mjs (enum de fases + transições)  ·  EARS: RP-008, RP-020..RP-022
**Arquivos:** `packages/cli/src/agent/phase/phase.mjs`
- [ ] **Test:** enum fechado (11 fases), tabela de transições válidas, next sugere próximo comando
- [ ] **Impl:** criar módulo com enum de fases + tabela de transições + função `next()`
- [ ] **Review:** 11 fases corretas? "done" não é fase? "current"/"next" são meta-comandos?

### TG-14 — Criar comando CLI `agent phase <fase>`  ·  EARS: RP-007..RP-010
**Arquivos:** `packages/cli/src/agent/phase/index.mjs`
- [ ] **Test:** 11 subcomandos + current + next, integração com registry
- [ ] **Impl:** criar comando CLI que atualiza fase em sessions.json via registry-sessions.mjs
- [ ] **Review:** comandos funcionam? Fase atualizada corretamente? Mensagens contextuais?

---

## FASE 5 — Integração com hooks (risco alto)

### TG-15 — Modificar hooks para usar registry  ·  EARS: RP-015
**Arquivos:** `.claude/hooks/session-guard.mjs`, `.claude/hooks/pretool-guard.mjs`, `.claude/hooks/posttool-guard.mjs`, `.claude/hooks/session-end-guard.mjs`
- [ ] **Test:** hooks leem registry via helper, mensagens contextuais com fase atual
- [ ] **Impl:** modificar .mjs files para importar registry-helper.mjs e injetar mensagens contextuais
- [ ] **Review:** mensagens são úteis? Rollback rápido se quebrar? Performance < 100ms?

---

## FASE 6 — Estratégia "stale" (risco médio)

### TG-16 — Adicionar flag `--legacy` em comandos antigos  ·  EARS: RP-023, RP-024
**Arquivos:** `packages/cli/src/agent/sync/*.mjs`, `packages/cli/src/github/sync/*.mjs`, `packages/cli/src/github/check/*.mjs`
- [ ] **Test:** flag funciona, comandos continuam funcionando
- [ ] **Impl:** adicionar flag `--legacy` em comandos antigos (opcional)
- [ ] **Review:** comandos marcados corretamente? Zero quebras?

### TG-17 — Criar usage-logger.mjs  ·  EARS: RP-024, RP-026, RP-027
**Arquivos:** `.prismanage/registry/usage.log`, `packages/cli/src/agent/phase/usage-logger.mjs`
- [ ] **Test:** todo comando com `--legacy` loga uso, formato correto
- [ ] **Impl:** criar helper de logging, integrar em comandos com `--legacy`
- [ ] **Review:** logs são úteis? Formato correto? Critério "<5 usos/mês após 60 dias" documentado?

---

## FASE 7 — Limpeza (risco baixo)

### TG-18 — Deletar módulos antigos  ·  EARS: RP-040
**Arquivos:** `packages/cli/src/agent/lib/session-registry.mjs`, `packages/cli/src/agent/lib/state.mjs`, `packages/cli/src/lib/agents-registry.mjs`
- [ ] **Test:** zero consumidores usando módulos antigos, tsc --noEmit passa
- [ ] **Impl:** deletar módulos antigos, atualizar import em consumidores para módulos novos
- [ ] **Review:** todos consumidores atualizados? Zero imports quebrados?

### TG-19 — Deletar arquivos antigos (após 60 dias)  ·  EARS: RP-035
**Arquivos:** `.prismanage/sessions.json`, `.prismanage/agents-state.json`, `.prismanage/agents.json`
- [ ] **Test:** 60 dias se passaram, zero comandos usando arquivos antigos
- [ ] **Impl:** deletar arquivos antigos, remover fallback em módulos novos
- [ ] **Review:** 60 dias se passaram? Zero comandos quebrados?

---

## FASE 8 — Validação final (risco baixo)

### TG-20 — Orquestrador revisa todas as fases  ·  EARS: RP-001..RP-040
**Arquivos:** todos os arquivos modificados
- [ ] **Test:** revisão de diff (bug + violação de arquitetura)
- [ ] **Impl:** orquestrador revisa cada TG, corrige bloqueadores
- [ ] **Review:** findings corrigidos? Zero bloqueadores?

### TG-21 — Testes de integração  ·  EARS: RP-006, RP-035
**Arquivos:** todos os arquivos modificados
- [ ] **Test:** comandos antigos continuam funcionando (compatibilidade 60 dias)
- [ ] **Impl:** rodar suíte de testes (node --test), validar comandos antigos vs novos
- [ ] **Review:** zero comandos quebrados? Compatibilidade total?

### TG-22 — Atualizar documentação  ·  EARS: todos
**Arquivos:** `docs/arquitetura/operacoes/*.md`, `docs/especificacoes/registry-phases/*.md`
- [ ] **Test:** docs referenciam módulos novos, paths corretos
- [ ] **Impl:** atualizar docs de operações para referenciar registry/phases
- [ ] **Review:** docs atualizados? Zero referências a módulos antigos?

---

## Resumo de arquivos

**Criar:**
- `.prismanage/registry/sessions.json`
- `.prismanage/registry/worktrees.json`
- `.prismanage/registry/agents.json`
- `.prismanage/registry/milestones.json`
- `.prismanage/registry/usage.log`
- `packages/cli/src/agent/phase/registry-sessions.mjs`
- `packages/cli/src/agent/phase/registry-worktrees.mjs`
- `packages/cli/src/agent/phase/registry-agents.mjs`
- `packages/cli/src/agent/phase/registry-milestones.mjs`
- `packages/cli/src/agent/phase/registry-helper.mjs`
- `packages/cli/src/agent/phase/phase.mjs`
- `packages/cli/src/agent/phase/index.mjs`
- `packages/cli/src/agent/phase/migrate.mjs`
- `packages/cli/src/agent/phase/usage-logger.mjs`

**Modificar:**
- `.claude/hooks/session-guard.mjs`
- `.claude/hooks/pretool-guard.mjs`
- `.claude/hooks/posttool-guard.mjs`
- `.claude/hooks/session-end-guard.mjs`
- `packages/cli/src/agent/sync/*.mjs` (adicionar flag `--legacy`)
- `packages/cli/src/github/sync/*.mjs` (adicionar flag `--legacy`)
- `packages/cli/src/github/check/*.mjs` (adicionar flag `--legacy`)
- `docs/arquitetura/operacoes/*.md` (atualizar referências)

**Deletar (após 60 dias):**
- `packages/cli/src/agent/lib/session-registry.mjs`
- `packages/cli/src/agent/lib/state.mjs`
- `packages/cli/src/lib/agents-registry.mjs`
- `.prismanage/sessions.json`
- `.prismanage/agents-state.json`
- `.prismanage/agents.json`

---

**Próximo TG:** TG-01 (Fase 1 — Schema do Registry) — pronto para implementar.

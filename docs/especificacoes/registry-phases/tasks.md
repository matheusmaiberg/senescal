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

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

## Modelo de execução — waves por grupo de tarefa

Cada **TG** passa por 3 waves antes do próximo começar:
1. **Wave 1 — Teste:** escreve os testes a partir do EARS; devem falhar (impl ausente).
2. **Wave 2 — Implementação:** lê os testes + spec, implementa, roda `tsc -b` + testes até verde.
3. **Wave 3 — Revisão:** revisa o diff do grupo; corrige bloqueadores e re-roda.

Ao final: **Wave final — dois checkers em paralelo:** anti-pattern + bugs.

> **Commits semânticos graduais:** um commit por TG após a Wave 3 passar. Atualize o [status.md](status.md) a cada TG.

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## Pré-requisitos / correções de spec

- [ ] Validar schema do registry com subagentes (pr-reviewer + analista)
- [ ] Decidir quais comandos antigos marcar como "stale" (ver decisions.md)
- [ ] Definir estratégia de migração (migrar vs começar do zero)

## FASE 1 — Schema do Registry (baixo risco)

### TG-01 — Criar schema sessions.json  ·  EARS: RP-001..RP-003
**Arquivos:** `.prismanage/registry/sessions.json`, `src/lib/registry.mjs`
- [ ] **Test:** schema validation (Zod), leitura/escrita atômica
- [ ] **Impl:** criar arquivo com schema (version, sessions, id, type, phase, worktreeId, agentId, milestoneId, issueId, timestamps)
- [ ] **Review:** schema está correto? Campos obrigatórios vs opcionais?

### TG-02 — Criar schema worktrees.json  ·  EARS: RP-004..RP-006
**Arquivos:** `.prismanage/registry/worktrees.json`
- [ ] **Test:** schema validation, integração com `git worktree list`
- [ ] **Impl:** criar arquivo com schema (version, worktrees, id, path, branch, status, sessionId, baseBranch, timestamps)
- [ ] **Review:** status enum correto? Link para session funciona?

### TG-03 — Criar schema agents.json  ·  EARS: RP-007..RP-009
**Arquivos:** `.prismanage/registry/agents.json`
- [ ] **Test:** schema validation, migração de personas existentes
- [ ] **Impl:** criar arquivo com schema (version, agents, personas)
- [ ] **Review:** personas existentes preservadas? Agents ativos linkados a sessions?

### TG-04 — Criar schema milestones.json  ·  EARS: RP-010..RP-012
**Arquivos:** `.prismanage/registry/milestones.json`
- [ ] **Test:** schema validation, tracking de fases
- [ ] **Impl:** criar arquivo com schema (version, milestones, id, number, title, status, sessions, phases)
- [ ] **Review:** fases trackeadas corretamente? Link para sessions funciona?

---

## FASE 2 — Migração de dados (risco médio)

### TG-05 — Migrar agents.json para registry  ·  EARS: RP-013..RP-015
**Arquivos:** `.prismanage/agents.json`, `.prismanage/registry/agents.json`
- [ ] **Test:** migração não perde dados, compatibilidade total
- [ ] **Impl:** ler agents.json antigo, criar registry/agents.json com personas + agents ativos
- [ ] **Review:** symlink ou cópia? Comandos antigos continuam funcionando?

### TG-06 — Criar worktrees.json do zero  ·  EARS: RP-016..RP-018
**Arquivos:** `.prismanage/registry/worktrees.json`
- [ ] **Test:** leitura de `git worktree list`, parsing correto
- [ ] **Impl:** ler worktrees ativas, criar registry/worktrees.json
- [ ] **Review:** status detectado corretamente? Branches parseadas?

### TG-07 — Criar sessions.json do zero  ·  EARS: RP-019..RP-021
**Arquivos:** `.prismanage/registry/sessions.json`
- [ ] **Test:** leitura de `.prismanage/sessions.json` (se existir), parsing correto
- [ ] **Impl:** ler sessões existentes, criar registry/sessions.json
- [ ] **Review:** fase detectada? Links para worktree/agent/milestone corretos?

---

## FASE 3 — Comando `agent phase` (risco médio-alto)

### TG-08 — Criar subcomandos `agent phase <fase>`  ·  EARS: RP-022..RP-032
**Arquivos:** `src/agent/phase/discover.mjs`, `context.mjs`, `create.mjs`, `validate.mjs`, `start.mjs`, `implement.mjs`, `gates.mjs`, `commit.mjs`, `push.mjs`, `pr.mjs`, `review.mjs`
- [ ] **Test:** cada fase atualiza registry corretamente
- [ ] **Impl:** criar 11 subcomandos, cada um atualiza `sessions.json` → `phase`
- [ ] **Review:** enum de fases correto? Transições válidas?

### TG-09 — Criar `agent phase current` + `agent phase next`  ·  EARS: RP-033..RP-035
**Arquivos:** `src/agent/phase/current.mjs`, `src/agent/phase/next.mjs`
- [ ] **Test:** current lê registry, next avança fase
- [ ] **Impl:** current mostra fase atual, next avança e sugere próximo comando
- [ ] **Review:** mensagens contextuais? Sugestões corretas?

---

## FASE 4 — Integração com hooks (risco alto)

### TG-10 — Criar helper `lib/registry.mjs`  ·  EARS: RP-036..RP-038
**Arquivos:** `src/lib/registry.mjs`
- [ ] **Test:** leitura de registry, sugestão de próximo comando
- [ ] **Impl:** helper lê registry e sugere próximo comando baseado na fase
- [ ] **Review:** performance < 100ms? Fallback se registry não existe?

### TG-11 — Modificar hooks para usar registry  ·  EARS: RP-039..RP-041
**Arquivos:** `.claude/hooks/config.json`
- [ ] **Test:** hooks mostram mensagens contextuais
- [ ] **Impl:** mensagens leêm registry (via helper), mostram fase atual + próximo comando
- [ ] **Review:** mensagens são úteis? Rollback rápido se quebrar?

---

## FASE 5 — Estratégia "stale" (risco médio)

### TG-12 — Adicionar flag `--legacy` em comandos antigos  ·  EARS: RP-042..RP-044
**Arquivos:** `src/agent/sync/*.mjs`, `src/github/sync/*.mjs`, `src/github/check/*.mjs`
- [ ] **Test:** flag funciona, comandos continuam funcionando
- [ ] **Impl:** adicionar flag `--legacy` em comandos antigos (opcional)
- [ ] **Review:** comandos marcados corretamente? Zero quebras?

### TG-13 — Log de uso em `usage.log`  ·  EARS: RP-045..RP-047
**Arquivos:** `.prismanage/registry/usage.log`, `src/lib/usage-logger.mjs`
- [ ] **Test:** todo comando antigo loga uso
- [ ] **Impl:** criar helper de logging, integrar em comandos antigos
- [ ] **Review:** logs são úteis? Formato correto?

---

## FASE 6 — Validação com subagentes (risco baixo)

### TG-14 — pr-reviewer revisa cada fase  ·  EARS: RP-048..RP-050
**Arquivos:** todos os arquivos modificados
- [ ] **Test:** revisão de diff (bug + violação de arquitetura)
- [ ] **Impl:** pr-reviewer revisa cada TG após Wave 3
- [ ] **Review:** findings corrigidos? Zero bloqueadores?

### TG-15 — analista analisa riscos  ·  EARS: RP-051..RP-053
**Arquivos:** todos os arquivos modificados
- [ ] **Test:** análise de riscos (o que pode quebrar?)
- [ ] **Impl:** analista analisa cada fase e sugere mitigações
- [ ] **Review:** riscos documentados? Mitigações suficientes?

### TG-16 — qa-bot roda testes de integração  ·  EARS: RP-054..RP-056
**Arquivos:** todos os arquivos modificados
- [ ] **Test:** comandos antigos vs novos (integração)
- [ ] **Impl:** qa-bot roda suíte de testes (comandos antigos + novos)
- [ ] **Review:** zero regressões? Testes de integração passam?

---

## Wave final — dois checkers
- [ ] **Anti-pattern checker** (`src/`): ports & adapters, factory/registry, ISP, DRY
- [ ] **Bugs checker** (`src/` + `.claude/hooks/`): comandos quebrados, hooks bloqueando trabalho

## Definition of Done (feature)
- [ ] Todo requisito `RP-NNN` do ears.md coberto por teste
- [ ] `tsc -b` limpo · suíte de testes verde · sem regressão
- [ ] Teste de **integração** do fluxo principal ponta-a-ponta (não só unidade)
- [ ] `status.md` atualizado e `decisions.md` registra as decisões tomadas
- [ ] Comandos antigos continuam funcionando (compatibilidade total)
- [ ] `usage.log` monitora uso de comandos antigos (2 semanas)

## Rastreabilidade TG → EARS → arquivos

| TG | EARS | Arquivos | Pronto p/ buildar |
|----|------|----------|-------------------|
| TG-01 | RP-001..RP-003 | `.prismanage/registry/sessions.json`, `src/lib/registry.mjs` | ✅ agora |
| TG-02 | RP-004..RP-006 | `.prismanage/registry/worktrees.json` | ✅ agora |
| TG-03 | RP-007..RP-009 | `.prismanage/registry/agents.json` | ✅ agora |
| TG-04 | RP-010..RP-012 | `.prismanage/registry/milestones.json` | ✅ agora |
| TG-05 | RP-013..RP-015 | `.prismanage/agents.json`, `.prismanage/registry/agents.json` | ⚠️ afeta prod |
| TG-06 | RP-016..RP-018 | `.prismanage/registry/worktrees.json` | ✅ agora |
| TG-07 | RP-019..RP-021 | `.prismanage/registry/sessions.json` | ✅ agora |
| TG-08 | RP-022..RP-032 | `src/agent/phase/*.mjs` | ⚠️ afeta prod |
| TG-09 | RP-033..RP-035 | `src/agent/phase/current.mjs`, `next.mjs` | ⚠️ afeta prod |
| TG-10 | RP-036..RP-038 | `src/lib/registry.mjs` | ✅ agora |
| TG-11 | RP-039..RP-041 | `.claude/hooks/config.json` | 🔒 bloqueado (risco alto) |
| TG-12 | RP-042..RP-044 | `src/agent/sync/*.mjs`, `src/github/sync/*.mjs` | ⚠️ afeta prod |
| TG-13 | RP-045..RP-047 | `.prismanage/registry/usage.log`, `src/lib/usage-logger.mjs` | ✅ agora |
| TG-14 | RP-048..RP-050 | todos | ✅ agora |
| TG-15 | RP-051..RP-053 | todos | ✅ agora |
| TG-16 | RP-054..RP-056 | todos | ✅ agora |

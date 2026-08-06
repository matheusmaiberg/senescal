---
feature: "registry-phases"
type: ears
title: "Registry Consolidado + Agent Phases — EARS"
status: draft
updated: "2026-08-06"
created: "2026-08-06"
prefix: "RP"
aliases: ["registry-phases-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — Registry Consolidado + Agent Phases

## Convenções

| Tipo EARS | Template |
|---|---|
| Ubíquo | "O sistema deve `<resposta>`" |
| Evento | "QUANDO `<gatilho>`, o sistema deve `<resposta>`" |
| Estado | "ENQUANTO `<estado>`, o sistema deve `<resposta>`" |
| Indesejado | "SE `<condição>`, o sistema deve `<resposta>`" |
| Opcional | "ONDE `<feature incluída>`, o sistema deve `<resposta>`" |

---

## 1. Registry (schema)

**RP-001** — O sistema deve persistir estado de sessões em `.prismanage/registry/sessions.json` com schema versionado (`version: 1`, campo `sessions`).

**RP-002** — O sistema deve persistir estado de worktrees em `.prismanage/registry/worktrees.json` com schema versionado (`version: 1`, campo `worktrees`).

**RP-003** — O sistema deve persistir estado de agents em `.prismanage/registry/agents.json` com schema versionado (`version: 1`, campos `agents` e `personas`).

**RP-004** — O sistema deve persistir estado de milestones em `.prismanage/registry/milestones.json` com schema versionado (`version: 1`, campo `milestones`).

**RP-005** — O sistema deve garantir write atômico por arquivo (tmp+rename+lock). SE crash ocorrer durante write, o arquivo alvo não deve ser corrompido. Teste: 100 escritas concorrentes + kill -9 no meio → zero arquivos corrompidos.

**RP-006** — O sistema deve manter compatibilidade total com comandos existentes durante 60 dias após migração (zero quebras imediatas).

---

## 2. Sessões e fases

**RP-007** — QUANDO uma sessão é criada, o sistema deve criar entrada em `sessions.json` com `phase: "discover"`, `type: "issue | docs | chore"`, e links para worktree/agent/milestone.

**RP-008** — QUANDO `agent phase <fase>` é executado, o sistema deve atualizar `sessions.json` → `phase` para a fase especificada (enum fechado: discover, context, create, validate, start, implement, gates, commit, push, pr, review).

**RP-009** — QUANDO `agent phase current` é executado, o sistema deve ler `sessions.json` e mostrar a fase atual da sessão (meta-comando, não fase).

**RP-010** — QUANDO `agent phase next` é executado, o sistema deve avançar a fase em `sessions.json` para a próxima fase na sequência (discover→context→create→validate→start→implement→gates→commit→push→pr→review) e sugerir o próximo comando (meta-comando, não fase).

---

## 3. Worktrees

**RP-011** — QUANDO uma worktree é criada, o sistema deve criar entrada em `worktrees.json` com `status: "active"`, `branch`, `path`, e link para sessionId.

**RP-012** — QUANDO uma worktree é mergeada, o sistema deve atualizar `worktrees.json` → `status: "merged"` e `mergedAt`.

---

## 4. Agents

**RP-013** — QUANDO um agente é iniciado, o sistema deve criar entrada em `agents.json` com `status: "active"`, `persona`, `personaName`, `provider`, e links para sessionId/worktreeId.

**RP-014** — QUANDO um agente finaliza, o sistema deve atualizar `agents.json` → `status: "finished"` e `lastSeenAt`.

---

## 5. Hooks contextuais

**RP-015** — QUANDO um hook é disparado (`.claude/hooks/*.mjs`), o sistema deve ler `sessions.json` via helper `registry-helper.mjs` e mostrar mensagem contextual com fase atual e próximo comando sugerido.

---

## 6. Estado inicial

**RP-016** — SE `sessions.json` não existe, o sistema deve criar com schema vazio (`version: 1`, `sessions: {}`).

**RP-017** — SE `worktrees.json` não existe, o sistema deve criar com schema vazio (`version: 1`, `worktrees: {}`).

**RP-018** — SE `agents.json` não existe, o sistema deve criar com schema vazio (`version: 1`, `agents: {}`, `personas: {}`).

**RP-019** — SE `milestones.json` não existe, o sistema deve criar com schema vazio (`version: 1`, `milestones: {}`).

---

## 7. Sugestões de próximos comandos

**RP-020** — SE a sessão atual está na fase "commit", `agent phase next` deve sugerir `agent phase push` como próximo comando.

**RP-021** — SE a sessão atual está na fase "push", `agent phase next` deve sugerir `agent phase pr` como próximo comando.

**RP-022** — SE a sessão atual está na fase "pr", `agent phase next` deve sugerir `agent phase review` como próximo comando.

---

## 8. Estratégia "stale" (com critérios objetivos)

**RP-023** — ONDE flag `--legacy` é usada em comando prismanage, o sistema deve marcar comando como "stale" no log.

**RP-024** — ONDE comando "stale" é executado, o sistema deve logar uso em `.prismanage/registry/usage.log` com timestamp, comando, e metadata.

**RP-025** — ONDE metadata é fornecida (issueId, milestoneId, etc.), o sistema deve persistir em `sessions.json` como JSON livre (campo `metadata`).

**RP-026** — ATÓ 60 dias de monitoramento, o sistema NÃO deve deprecar comandos antigos marcados como "stale" (janela mínima de observação).

**RP-027** — SE comando marcado "stale" tem <5 usos/mês após 60 dias, o sistema deve emitir alerta (não deprecar automaticamente — decisão humana).

---

## 9. Atualização de estado

**RP-028** — ENQUANTO a sessão está ativa, o sistema deve atualizar `updatedAt` em `sessions.json` a cada mudanças de fase.

**RP-029** — ENQUANTO a worktree está ativa, o sistema deve manter `status: "active"` em `worktrees.json`.

**RP-030** — ENQUANTO o agente está ativo, o sistema deve manter `status: "active"` em `agents.json` e atualizar `lastSeenAt`.

**RP-031** — ENQUANTO o milestone está ativo, o sistema deve rastrear contagem de fases em `milestones.json` → `phases`.

---

## 10. Migração e compatibilidade

**RP-032** — QUANDO a migração é executada, o sistema deve migrar dados de `.prismanage/sessions.json` para `.prismanage/registry/sessions.json` sem perda (adicionar campos phase/type/links defaults).

**RP-033** — QUANDO a migração é executada, o sistema deve migrar dados de `.prismanage/agents-state.json` para `.prismanage/registry/agents.json` sem perda.

**RP-034** — QUANDO a migração é executada, o sistema deve migrar personas de `.prismanage/agents.json` para `.prismanage/registry/agents.json` (campo `personas`) sem perda.

**RP-035** — DURANTE 60 dias após migração, o sistema deve manter arquivos antigos (`.prismanage/sessions.json`, `agents-state.json`, `agents.json`) legíveis por comandos antigos (compatibilidade).

---

## 11. Módulos novos (substituição de antigos)

**RP-036** — O sistema deve criar `packages/cli/src/agent/phase/registry-sessions.mjs` (Port + Adapter) que SUBSTITUI `src/agent/lib/session-registry.mjs`.

**RP-037** — O sistema deve criar `packages/cli/src/agent/phase/registry-worktrees.mjs` (Port + Adapter) novo (não há equivalente anterior).

**RP-038** — O sistema deve criar `packages/cli/src/agent/phase/registry-agents.mjs` (Port + Adapter) que SUBSTITUI `src/agent/lib/state.mjs` + `src/lib/agents-registry.mjs`.

**RP-039** — O sistema deve criar `packages/cli/src/agent/phase/registry-milestones.mjs` (Port + Adapter) novo (não há equivalente anterior).

**RP-040** — APÓS 60 dias da migração, o sistema deve deletar módulos antigos (`session-registry.mjs`, `state.mjs`, `agents-registry.mjs`) e atualizar consumidores para usar módulos novos.

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| RP-001..RP-006 | Registry (schema) | `.prismanage/registry/*.json` |
| RP-007..RP-010 | Sessões e fases | `packages/cli/src/agent/phase/phase.mjs` |
| RP-011..RP-012 | Worktrees | `packages/cli/src/agent/phase/registry-worktrees.mjs` |
| RP-013..RP-014 | Agents | `packages/cli/src/agent/phase/registry-agents.mjs` |
| RP-015 | Hooks contextuais | `.claude/hooks/*.mjs` + `packages/cli/src/agent/phase/registry-helper.mjs` |
| RP-016..RP-019 | Estado inicial | `packages/cli/src/agent/phase/registry-*.mjs` |
| RP-020..RP-022 | Sugestões | `packages/cli/src/agent/phase/phase.mjs` |
| RP-023..RP-027 | Estratégia "stale" | `packages/cli/src/agent/phase/usage-logger.mjs` |
| RP-028..RP-031 | Atualização de estado | `packages/cli/src/agent/phase/registry-*.mjs` |
| RP-032..RP-035 | Migração e compatibilidade | `packages/cli/src/agent/phase/migrate.mjs` |
| RP-036..RP-040 | Módulos novos | `packages/cli/src/agent/phase/registry-*.mjs` |

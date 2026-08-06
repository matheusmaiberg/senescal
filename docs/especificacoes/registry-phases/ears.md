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

**RP-001** — O sistema deve persistir estado de sessões em `.prismanage/registry/sessions.json` com schema versionado.

**RP-002** — O sistema deve persistir estado de worktrees em `.prismanage/registry/worktrees.json` com schema versionado.

**RP-003** — O sistema deve persistir estado de agents em `.prismanage/registry/agents.json` com schema versionado.

**RP-004** — O sistema deve persistir estado de milestones em `.prismanage/registry/milestones.json` com schema versionado.

**RP-005** — O sistema deve garantir atomic writes no registry (zero corrupção de dados).

**RP-006** — O sistema deve manter compatibilidade total com comandos existentes (zero quebras).

---

## 2. Sessões e fases

**RP-007** — QUANDO uma sessão é criada, o sistema deve criar entrada em `sessions.json` com `phase: "discover"`, `type: "issue | docs | chore"`, e links para worktree/agent/milestone.

**RP-008** — QUANDO `agent phase <fase>` é executado, o sistema deve atualizar `sessions.json` → `phase` para a fase especificada.

**RP-009** — QUANDO `agent phase current` é executado, o sistema deve ler `sessions.json` e mostrar a fase atual da sessão.

**RP-010** — QUANDO `agent phase next` é executado, o sistema deve avançar a fase em `sessions.json` e sugerir o próximo comando.

---

## 3. Worktrees

**RP-011** — QUANDO uma worktree é criada, o sistema deve criar entrada em `worktrees.json` com `status: "active"`, `branch`, `path`, e link para sessionId.

**RP-012** — QUANDO uma worktree é mergeada, o sistema deve atualizar `worktrees.json` → `status: "merged"` e `mergedAt`.

---

## 4. Agents

**RP-013** — QUANDO um agente é iniciado, o sistema deve criar entrada em `agents.json` com `status: "active"`, `persona`, e links para sessionId/worktreeId.

**RP-014** — QUANDO um agente finaliza, o sistema deve atualizar `agents.json` → `status: "finished"`.

---

## 5. Hooks contextuais

**RP-015** — QUANDO um hook é disparado, o sistema deve ler `sessions.json` e mostrar mensagem contextual com fase atual e próximo comando.

---

## 6. Estado inicial

**RP-016** — SE `sessions.json` não existe, o sistema deve criar com schema vazio (version: 1, sessions: {}).

**RP-017** — SE `worktrees.json` não existe, o sistema deve criar com schema vazio (version: 1, worktrees: {}).

**RP-018** — SE `agents.json` não existe, o sistema deve criar com schema vazio (version: 1, agents: {}, personas: {}).

**RP-019** — SE `milestones.json` não existe, o sistema deve criar com schema vazio (version: 1, milestones: {}).

---

## 7. Sugestões de próximos comandos

**RP-020** — SE a sessão atual está na fase "commit", o sistema deve sugerir `agent phase push` como próximo comando.

**RP-021** — SE a sessão atual está na fase "push", o sistema deve sugerir `agent phase pr` como próximo comando.

**RP-022** — SE a sessão atual está na fase "pr", o sistema deve sugerir `agent phase review` como próximo comando.

---

## 8. Estratégia "stale" (opcional)

**RP-023** — ONDE flag `--legacy` é usada, o sistema deve marcar comando como "stale".

**RP-024** — ONDE comando "stale" é executado, o sistema deve logar uso em `.prismanage/registry/usage.log`.

**RP-025** — ONDE metadata é fornecida, o sistema deve persistir em `sessions.json` como JSON livre.

---

## 9. Atualização de estado

**RP-026** — ENQUANTO a sessão está ativa, o sistema deve atualizar `updatedAt` em `sessions.json` a cada mudança de fase.

**RP-027** — ENQUANTO a worktree está ativa, o sistema deve manter `status: "active"` em `worktrees.json`.

**RP-028** — ENQUANTO o agente está ativo, o sistema deve manter `status: "active"` em `agents.json` e atualizar `lastSeenAt`.

**RP-029** — ENQUANTO o milestone está ativo, o sistema deve rastrear fases em `milestones.json` → `phases`.

**RP-030** — ATÉ 2 semanas de monitoramento, o sistema não deve deprecar comandos antigos marcados como "stale".

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| RP-001..RP-006 | Registry (schema) | `.prismanage/registry/*.json` |
| RP-007..RP-010 | Sessões e fases | `src/agent/phase/*.mjs` |
| RP-011..RP-012 | Worktrees | `src/agent/sync/*.mjs` |
| RP-013..RP-014 | Agents | `src/agent/sync/*.mjs` |
| RP-015 | Hooks contextuais | `.claude/hooks/config.json` |
| RP-016..RP-019 | Estado inicial | `src/lib/registry.mjs` |
| RP-020..RP-022 | Sugestões | `src/lib/registry.mjs` |
| RP-023..RP-025 | Estratégia "stale" | `src/lib/usage-logger.mjs` |
| RP-026..RP-030 | Atualização de estado | `src/lib/registry.mjs` |

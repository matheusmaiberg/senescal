---
feature: "sync-fluxo-fixes"
type: prd
title: "Eliminar as categorias de falha do fluxo prismanage (TEMAS 1-9 + L1-L7)"
status: in-progress
owner: "Matheus Maiberg"
updated: "2026-07-17"
created: "2026-07-15"
scope: "packages/cli/src/github/{check,sync,lib} + src/agent + templates/claude/{hooks,workflows} + bin/_engine"
aliases: ["sync-fluxo-fixes-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Sync Fluxo Fixes

O prismanage promete um pipeline determinístico (issue → branch → implementação → PR → review → merge) sem que o usuário precise lembrar de nada — mas um inventário consolidado (handoff 2026-07-17, TEMAS 1-9 + lacunas L1-L7) mostra categorias inteiras de atrito chegando ao orquestrador: estado zombie de issues fechadas, fechamento de sub-issues por fuzzy-match, hooks com falso positivo diário, deadlock do fluxo canônico de start, e a falta de paridade com `gh` que empurra agentes para comandos crus bloqueados. Esta feature corrige a CAUSA-RAIZ de cada categoria para que nenhum desses casos volte a chegar ao usuário.

## 1. Problema e contexto

Duas gerações de problemas convivem sob este slug:

- **FASE 0 (shipped, 2026-07-15):** 6 CASOS do fluxo `github sync` no repo
  consumidor (spec-PR sem issue, done de PR já merged, milestone via REST,
  body-file, reconcile standalone). Entregues em PR único; mantidos como
  histórico (D-02).
- **Inventário 2026-07-17 (este PRD):** 9 TEMAS verificados ao vivo + 7 lacunas
  de paridade (L1-L7). Destaques por severidade:
  - **TEMA 1 (CRÍTICO, recaiu 2×):** `check context`/`check playbook` reportam
    issue CLOSED como acionável — a #95 fechada desde 15/07 ainda aparece
    `[In Progress]` hoje; causou o PR #113 conflitante e um ciclo inteiro de
    worktree+implementor desperdiçado.
  - **TEMA 7:** `sync done` fecha sub-issues não implementadas em cascata via
    fuzzy-match de título (`lib/reconcile.mjs:48-56,95-127`).
  - **TEMA 2+L7:** 4 hooks aplicam regex sobre o comando cru — bloqueiam
    mensagens de commit e patterns de grep (reproduzido nesta sessão), e o
    `posttool-clear-hint` dispara com `--help`.
  - **TEMA 3:** o fluxo canônico `sync start → implementor → commit` deadlocka
    no dir principal (gates do pretool-guard); o workaround é evasão (`git -C`).
  - **L1-L6:** sem `check issue <n>`, sem `update-desc #N`, sem `sync pr
    --issue/--closes`, sem `journal --body-file`, help sem schema de flags —
    cada lacuna empurra o agente para o `gh` cru que o lock proíbe.

## 2. Objetivos e não-objetivos

**Objetivo:** eliminar as CATEGORIAS (não instâncias): estado canônico da issue
em toda superfície de leitura; fechamento pós-merge 100% determinístico; hooks
que parseiam o verbo real (mais precisão E mais recall); start worktree-first
sem deadlock; paridade determinística com os verbos `gh` de leitura/edição;
ambiente Windows e backends não-Anthropic como cidadãos de primeira classe.

**Não-objetivos (⛔):** mudar o contrato 1-issue-1-PR como DEFAULT do `sync pr`
(multi-issue é opt-in via `--closes`); migrar Projects; afrouxar qualquer
proteção de hook (o objetivo é precisão, nunca remoção de barreira); redesenhar
o modelo de labels `pipeline:*` (só transição terminal).

## 3. Estado atual (factual — parseado 2026-07-17)

- `queries.mjs:451-461` — `findIssueWithMetadata` descarta `data.state` e não
  deriva `pipelineState`; `sync/start.mjs:141` lê `meta.pipelineState`
  (sempre `undefined` → lease-check morto).
- `check/context.mjs:460` — In Progress vem só do status do board; nenhum
  cross-check com o state da issue.
- `check/playbook.mjs:24-64` — valida formato do body, nunca o state.
- `lib/reconcile.mjs:48-56` — 3º fallback fuzzy `findIssue(prTitle)`;
  `:95-127` — fecha TODAS as sub-issues OPEN da primeira issue.
- `templates/claude/hooks/` — `pretool-prismanage-lock.mjs:21-39` e
  `pretool-guard.mjs:28-34` casam regex no comando cru;
  `pretool-package-manager.mjs:40` já é token-based mas o split ignora aspas;
  `posttool-clear-hint.mjs:23` não exclui `--help`/`--dry-run`.
- `sync/start.mjs:169-176` — `git checkout -b` no repoRoot compartilhado.
- `agent/sync/start.mjs:296-412` — provisionamento completo de worktree
  (add, registry, nonce, .env, junction) inline, não reutilizável.
- `agent/sync/remove.mjs:65-73` — compara contra o integrationBranch LOCAL.
- `templates/claude/workflows/agent-task.mjs:68,84,141` — `cd app && npx tsc`,
  `model:'sonnet'`, `model:'opus'`.

## 4. Solução proposta

Quatro frentes em três fases (rastreabilidade completa no [ears.md](ears.md) e
[tasks.md](tasks.md)):

1. **f1 — Integridade de estado e fluxo:** `findIssueWithMetadata` ganha
   `state`+`pipelineState` e todo consumidor (context/playbook/start) checa;
   reconcile perde o fuzzy e a cascata, e limpa a label `pipeline:*` ao fechar;
   tokenizador compartilhado ciente de aspas para os 4 hooks (no TEMPLATE);
   `sync start` provisiona worktree por padrão no dir principal (helper único
   extraído do agent start).
2. **f2 — Paridade gh:** `check issue <n>`, `update-desc #N`, `sync pr
   --issue/--closes`, docs-PR sancionado, `journal --body-file`, schema de
   flags no help.
3. **f3 — Ambiente & DX:** remove vs origin, workflows sem model pin/path fixo,
   gates e lifecycle Windows-safe, global vs local.

## 5. Requisitos

Ver [ears.md](ears.md) — SFF-001..055, cada um com evidência arquivo:linha.

## 6. Decisões tomadas

Ver [decisions.md](decisions.md): D-01 (mesmo slug, FASE 0 histórica),
D-02 (prefixo SFF), D-03 (corte de fases por dor, não por módulo), D-04
(fechar issue REMOVE a label pipeline:* — sem estado terminal novo), D-05
(hooks: tokenizar com máscara de aspas; precisão + recall), D-06 (worktree-first
com helper extraído, `--here` p/ comportamento antigo), D-07 (fuzzy-close
removido sem flag de compat).

## 7. Fases de entrega

1 fase = 1 milestone (`sync-fluxo-fixes/f<N> — <título>`); TGs viram
sub-issues playbook. f1 primeiro (maior ROI — handoff §Priorização).

## 8. Riscos e mitigações

- Regressão em check/sync core → testes puros novos + suíte completa como gate.
- Hooks: perda de proteção ao refinar → testes de recall (`git -C`) obrigatórios
  no mesmo PR que os de precisão.
- Worktree-first muda hábito de consumo → `--here` preserva o modo atual e o
  next_command explica o novo caminho.

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md)

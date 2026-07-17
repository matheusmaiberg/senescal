---
feature: "sync-fluxo-fixes"
type: decisions
title: "Sync Fluxo Fixes — Decisões"
updated: "2026-07-17" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
aliases: ["sync-fluxo-fixes-decisions"]
cssclasses: [spec, spec-decisions]
tags: [spec, decisions]
---

# Sync Fluxo Fixes — Decisões (log ADR-lite)

## D-07 — Fuzzy-close removido sem flag de compatibilidade
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** o 3º fallback de `resolveLinkedIssues` (fuzzy por título) é REMOVIDO, e a cascata de sub-issues só fecha as explicitamente referenciadas no PR — sem flag para reativar o comportamento antigo.
- **Contexto / porquê:** o fallback já fechou sub-issues não implementadas (memória `sync-done-spec-pr-closes-umbrella-subissues`). PR sem issue já mergeia sem fechar nada (comportamento correto existente). Uma flag de compat manteria viva a categoria de bug.
- **Alternativas rejeitadas:** `--fuzzy` opt-in — ninguém deve optar por fechamento não-determinístico; confirmar interativamente — quebra automação.
- **Impacto:** `lib/reconcile.mjs`; SFF-010..011; TG-07.

## D-06 — `sync start` worktree-first com helper extraído; `--here` preserva o modo atual
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** `github sync start <n>` no working dir PRINCIPAL provisiona worktree `worktrees/issue-<N>` via helper `provisionWorktree` extraído de `agent/sync/start.mjs` (worktree add + registry + nonce + .env + junction). Em worktree isolada, mantém checkout in place. `--here` força o comportamento antigo (sob o gate detached existente).
- **Contexto / porquê:** os 2 gates do pretool-guard deadlockam o fluxo canônico no dir principal (TEMA 3); a saída hoje é evasão (`git -C`). Criar a branch fora do dir compartilhado remove a causa; extrair o helper evita duplicar os 6 passos de provisão (DRY).
- **Alternativas rejeitadas:** ensinar o guard a "sancionar" o sync start — mantém 2 sessões no mesmo HEAD (a causa real da colisão #47); delegar ao plugin agent start inteiro — acopla naming `agent/<nome>` e semântica de registro que não servem a issues.
- **Impacto:** `agent/lib/provision.mjs` (novo), `agent/sync/start.mjs`, `github/sync/start.mjs`; SFF-030..032; TG-09.

## D-05 — Hooks: tokenizador compartilhado com máscara de aspas (precisão + recall juntos)
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** um helper único `templates/claude/hooks/lib/command-verbs.mjs` mascara spans entre aspas, segmenta por `; & | ( ) \n` e extrai o verbo real de cada segmento (incluindo `git -C <path> <verbo>` e flags globais). Os 4 hooks consomem o helper; nenhum hook mantém regex própria sobre o comando cru.
- **Contexto / porquê:** falso positivo reproduzido AO VIVO nesta sessão (`grep` com alternation `|` dentro de aspas → segmento começando com `npx`). Ao mesmo tempo, o guard NÃO pega `git -C x commit` (evasão conhecida) — a mesma tokenização resolve os dois lados. Barreiras não podem afrouxar: teste de recall no mesmo PR.
- **Alternativas rejeitadas:** consertar hook a hook com regex mais esperta — DRY zero e recorrência garantida; parser de shell completo (AST) — complexidade desproporcional p/ um guard auditável.
- **Impacto:** 4 hooks do template + `hooks/lib/` novo; SFF-020..024; TG-08. Fix no TEMPLATE; `.claude/hooks/` re-hidrata via `setup run claude --overwrite`.

## D-04 — Fechar issue REMOVE a label `pipeline:*` (sem estado terminal novo)
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** ao fechar/mover para Done no reconcile, a label `pipeline:*` da issue é removida. NÃO se cria `pipeline:done`.
- **Contexto / porquê:** o state CLOSED da issue JÁ é o sinal terminal canônico; uma label terminal duplicaria a fonte de verdade (o drift do TEMA 1 nasceu exatamente de fonte duplicada board × state).
- **Alternativas rejeitadas:** `pipeline:done` — segunda fonte de verdade; job de polling — trata sintoma, não causa.
- **Impacto:** `lib/reconcile.mjs`; SFF-012; TG-07.

## D-03 — Corte de fases por DOR (integridade → paridade → ambiente), não por módulo
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** f1 = integridade de estado e fluxo (TEMAS 1, 7, 2+L7, 3); f2 = paridade gh (L1..L6 + TEMA 6); f3 = ambiente/DX (TEMAS 4, 5, 8, 9).
- **Contexto / porquê:** segue o ROI do handoff: o state drift queima ciclos inteiros (recaiu 2×), hooks geram atrito diário e o deadlock invalida o fluxo canônico — juntos formam a fase "o pipeline diz a verdade e anda". A paridade gh (f2) só reduz o IMPULSO de usar `gh` cru depois que o fluxo sancionado funciona (f1). Ambiente (f3) são papercuts independentes.
- **Alternativas rejeitadas:** corte por módulo (check/sync/hooks) — espalharia o TEMA 1 em 3 fases; uma fase única — PR gigante, review fraco.
- **Impacto:** tasks.md FASES 1-3; milestones `sync-fluxo-fixes/f1..f3`.

## D-02 — Prefixo EARS: SFF (o SYN da FASE 0 nunca gerou requisitos)
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** os requisitos usam prefixo `SFF`. O `prefix: "SYN"` que constava no tasks.md da FASE 0 é abandonado.
- **Contexto / porquê:** o ears.md ficou template na entrega da FASE 0 — não existe nenhum `SYN-NNN` referenciado em lugar algum; adotar SFF (slug da feature) casa com o padrão das demais specs sem quebrar rastreabilidade nenhuma.
- **Alternativas rejeitadas:** manter SYN — sigla não mapeia para o slug e não há legado a preservar.
- **Impacto:** ears.md, tasks.md, milestone f1.

## D-01 — Mesmo slug `sync-fluxo-fixes`; trabalho de 2026-07-15 vira FASE 0 histórica
- **Data:** 2026-07-17
- **Tipo:** técnica
- **Status:** aceita
- **Decisão:** a spec NÃO é renomeada nem duplicada: os 6 CASOS shipped em 2026-07-15 ficam registrados como FASE 0 (SHIPPED) no tasks.md, e o novo inventário (TEMAS 1-9 + L1-L7) ocupa as FASES 1-3.
- **Contexto / porquê:** o scaffold já existia meio-preenchido (prd/tasks com os 6 CASOS; ears/status/decisions/context template). O tema é o mesmo — falhas do fluxo sync — e o mapeamento spec↔milestone é por slug; um slug novo órfão duplicaria a história.
- **Alternativas rejeitadas:** spec nova `prismanage-flow-integrity` — perderia o vínculo com o histórico e violaria a instrução de preencher esta spec; apagar a FASE 0 — apagaria decisão/entrega real.
- **Impacto:** prd/tasks/ears reestruturados; numeração de TG contínua (TG-06+).

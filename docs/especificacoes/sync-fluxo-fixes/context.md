---
feature: "sync-fluxo-fixes"
type: context
title: "Sync Fluxo Fixes — Contexto"
updated: "2026-07-17" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
aliases: ["sync-fluxo-fixes-context"]
cssclasses: [spec, spec-context]
tags: [spec, context]
---

# Sync Fluxo Fixes — Contexto para o agente (onboarding)

## Leia primeiro (na ordem)
1. `docs/especificacoes/sync-fluxo-fixes/ears.md` — cada requisito com evidência arquivo:linha
2. `packages/cli/src/github/lib/playbook.mjs` — parsing puro (parseDependsOn, validatePlaybook, PIPELINE_STATES, listMilestoneIssues)
3. `packages/cli/src/github/lib/queries.mjs` — camada REST/GraphQL crua (findIssueWithMetadata:435)
4. `packages/cli/src/github/lib/plugin-kit.mjs` — prólogo DRY dos plugins (requireAuth/requireIssueArg)
5. `packages/cli/templates/claude/hooks/` — FONTE dos hooks (`.claude/hooks/` é cópia hidratada)
6. `packages/cli/src/agent/lib/worktree.mjs` + `agent/sync/start.mjs` — máquina de worktrees

## Padrão a espelhar
- **Pure functions exportadas + teste unitário** (ex.: `decide()` em `pretool-package-manager.mjs` com `test/pretool-package-manager.test.mjs`; `checkLeaseConflict` em `sync/start.mjs`). Toda decisão nova nasce pura e testável sem rede.
- **Camadas:** plugins → plugin-kit → github.mjs (facade injeta REPO_OWNER/REPO_NAME) → queries/mutations (recebem owner/name explícitos). Nunca pular camada.
- **Seams de teste:** `_deps` opcional injetando lookups (ver `resolveIssueRef`).

## Glossário do domínio
- **board** — GitHub Projects v2 (status In Progress/Done); **state** — open/closed da issue (canônico). O TEMA 1 é a confusão entre os dois.
- **pipeline:\*** — label exclusiva de estado do pipeline (`spec|ready|implementing|fix-1|fix-2|review|escalated`); ver `PIPELINE_STATES`.
- **umbrella/guarda-chuva** — issue com sub-issues (`isUmbrella`); excluída da fila.
- **worktree principal × isolada** — 1ª entrada de `git worktree list` = principal (compartilhada, protegida pelos guards); isoladas em `worktrees/` (agente é dono).
- **template × instalado** — hooks/workflows vivem em `packages/cli/templates/claude/` (fonte) e são copiados p/ `.claude/` por `setup run claude`.

## Invariantes inquebráveis
- Hooks NUNCA perdem proteção ao ganhar precisão (teste de recall junto com o de precisão).
- Fechamento de issue só por referência EXPLÍCITA (Closes #N / branch issue-N) — zero heurística.
- state CLOSED é a fonte terminal de verdade — nenhuma label/board pode contradizê-lo numa superfície de leitura.
- Nenhum código assume modelos Claude (`model:` proibido em workflows/templates).
- Tudo roda no Windows: testes via `cd packages/cli && node --test test/<arquivo>.mjs`; nunca `rm -rf` em worktree (junction de node_modules).
- Monorepo pnpm; hooks fail-open (bug no guard nunca trava trabalho legítimo).

## Do / Don't
- ✅ corrigir hooks no TEMPLATE e listar re-hidratação como passo do PR
- ✅ extrair helper compartilhado ANTES de tocar 2 consumidores (DRY)
- ✅ testes de regressão para bugs recorrentes (TEMA 1 recaiu 2×)
- ❌ editar `.claude/hooks/` como se fosse fonte
- ❌ `git add -A`; `gh issue create`; `git push` direto
- ❌ workaround que preserva a categoria do bug (flag de compat p/ fuzzy-close etc.)

## Comandos úteis
- Testes (tudo): `cd packages/cli && node --test`
- Teste único: `cd packages/cli && node --test test/<arquivo>.test.mjs`
- CLI local (worktree): `node packages/cli/bin/prismanage.mjs <domain> <action> <sub>`
- Gates de uma issue: `prismanage github check gates <n>`

## Fonte de verdade
O contrato vive no código de `packages/cli/src/` e `packages/cli/templates/`;
este doc é intenção. Divergiu → o ears.md aponta a linha real; re-verifique
antes de implementar (arquivos mudam entre sessões).

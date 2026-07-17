---
feature: "sync-fluxo-fixes"
type: ears
title: "Sync Fluxo Fixes — EARS"
updated: "2026-07-17" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
prefix: "SFF"   # prefixo dos requisitos
aliases: ["sync-fluxo-fixes-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — Sync Fluxo Fixes

Requisitos numerados e testáveis derivados do [prd.md](prd.md). Prefixo `SFF`.
Cada requisito cita a **evidência** (arquivo:linha real, ou memória de sessão) —
tese da feature: *nenhum desses casos deveria chegar ao usuário*.

> A FASE 0 (6 CASOS do fluxo sync no repo consumidor) foi entregue ANTES desta
> numeração existir (prefixo planejado SYN nunca gerou EARS; ver decisions.md
> D-02). Os requisitos abaixo cobrem o inventário 2026-07-17 (TEMAS 1–9 do
> handoff + lacunas L1–L7).

## 1. Estado canônico da issue (TEMA 1 — CRÍTICO, recorrente 2×)

**SFF-001** — QUANDO uma issue estiver CLOSED no GitHub, o sistema deve fazer `check context` exibi-la como *drift de board* (aviso "CLOSED mas In Progress no board" + fix_hint), nunca como task In Progress ativa. *Evidência: `check/context.mjs:460` filtra só pelo status do board; ao vivo 2026-07-17 o contexto ainda mostra `[In Progress] #95` com a #95 CLOSED desde 15/07.*

**SFF-002** — QUANDO `check playbook <n>` for chamado numa issue CLOSED, o sistema deve falhar reportando "issue CLOSED" (nunca "playbook executável"). *Evidência: `check/playbook.mjs:24-64` valida apenas o body; `queries.mjs:435-462` nem retorna `state`.*

**SFF-003** — SE `sync start <n>` referenciar uma issue CLOSED, o sistema deve recusar sem criar branch nem worktree. *Evidência: `sync/start.mjs:120-135` resolve a ref e segue sem olhar o state (foi o que disparou worktree + implementor na #95 fechada).*

**SFF-004** — O sistema deve fazer `findIssueWithMetadata` retornar `state` e `pipelineState` (derivado das labels, como em `lib/playbook.mjs:224`). *Evidência: `queries.mjs:451-461` descarta `data.state` e não deriva `pipelineState`.*

**SFF-005** — QUANDO o lease-check de `sync start` avaliar uma issue, ele deve receber o `pipelineState` real da issue. *Evidência: `sync/start.mjs:141` lê `meta.pipelineState`, que `findIssueWithMetadata` nunca retorna → sempre `undefined` → `checkLeaseConflict` é código morto.*

**SFF-006** — ENQUANTO houver issues CLOSED no milestone, `check queue` deve mantê-las fora da fila — comportamento atual (`check/queue.mjs:176` usa `state: 'open'`) protegido por teste de regressão. *Evidência: bug recaiu 2× (#95 → PR #113 conflitante); teste é obrigatório.*

## 2. Fechamento determinístico pós-merge (TEMA 7)

**SFF-010** — SE um PR não tiver `closingIssuesReferences` nem branch no padrão `issue-<N>`, o reconcile deve concluir SEM fechar nem mover issue alguma — nunca adivinhar por fuzzy de título. *Evidência: `lib/reconcile.mjs:48-56` cai em `findIssue(prTitle)` por substring (memória `sync-done-spec-pr-closes-umbrella-subissues`).*

**SFF-011** — O sistema deve fechar apenas issues explicitamente referenciadas pelo PR; sub-issues abertas de uma issue-pai NUNCA são fechadas em cascata por inferência. *Evidência: `lib/reconcile.mjs:95-127` fecha TODAS as sub-issues OPEN da primeira issue resolvida.*

**SFF-012** — QUANDO o reconcile mover uma issue fechada para Done, o sistema deve remover a label `pipeline:*` órfã dessa issue. *Evidência: `lib/reconcile.mjs` não toca labels; labels `pipeline:implementing` sobrevivem ao fechamento (raiz do state drift do TEMA 1).*

## 3. Hooks com precisão de verbo (TEMA 2 + L7)

**SFF-020** — SE um literal proibido aparecer apenas entre aspas ou em prosa (mensagem de `git commit -m`, pattern de `grep`, `echo`), os hooks PreToolUse não devem bloquear. *Evidência: `templates/claude/hooks/pretool-prismanage-lock.mjs:21-39` (regex no comando cru); `pretool-package-manager.mjs:40` (split `[\n;&|()]+` cego a aspas — reproduzido AO VIVO em 2026-07-17: `grep -n "model:\|npx tsc\|cd app"` bloqueado); `pretool-guard.mjs:28-34`.*

**SFF-021** — QUANDO o verbo real for executado — inclusive nas formas `git -C <path> <verbo>` e com flags globais antes do verbo — os hooks devem aplicar a proteção (a precisão deve AUMENTAR o recall, não afrouxar). *Evidência: `pretool-guard.mjs:28-34` não casa `git -C <wt> commit` (a evasão documentada na memória `orchestrator-worktree-not-syncstart`).*

**SFF-022** — O sistema deve concentrar o parsing de comando dos hooks num helper compartilhado (`templates/claude/hooks/lib/`), consumido pelos 4 hooks e coberto por testes unitários (prosa em commit, pattern de grep, echo, encadeamento `&&`/`;`, `git -C`). *Evidência: hoje cada hook reimplementa matching próprio; `pretool-package-manager.mjs` já exporta `decide()` testada — padrão a generalizar.*

**SFF-023** — QUANDO `github sync done` rodar com `--help` ou `--dry-run`, o `posttool-clear-hint` não deve sinalizar fronteira de contexto. *Evidência: `posttool-clear-hint.mjs:23` — `/\bgithub\s+sync\s+done\b/` disparou com `sync done --help` (L7).*

**SFF-024** — O sistema deve corrigir os hooks no TEMPLATE (`packages/cli/templates/claude/hooks/`) — `.claude/hooks/` é cópia hidratada por `prismanage setup run claude` e nunca é editada como fonte. *Evidência: `setup/run/claude.mjs:61-68` copia recursivamente de `templates/claude/`.*

## 4. Fluxo start sem deadlock (TEMA 3)

**SFF-030** — QUANDO `sync start <n>` rodar com cwd no working dir PRINCIPAL, o sistema deve provisionar uma worktree isolada (branch `<tipo>/issue-<N>` nasce FORA do dir compartilhado) e apontar o `next_command` para ela. *Evidência: `sync/start.mjs:169-176` faz `git checkout -b` no repoRoot; os gates do `pretool-guard` bloqueiam o commit subsequente (memória `orchestrator-worktree-not-syncstart`, episódio #32/PR #77).*

**SFF-031** — ENQUANTO o cwd for uma worktree isolada, `sync start <n>` deve manter o comportamento atual (checkout in place — o agente é dono da árvore). *Evidência: `agent/lib/worktree.mjs:182-229` (`requireDetachedMain` já distingue main × worktree).*

**SFF-032** — O sistema deve prover o provisionamento de worktree como função única compartilhada entre `agent sync start` e `github sync start` (worktree add + registry + nonce `.agent-owner` + `.env` + junction de node_modules — zero duplicação). *Evidência: `agent/sync/start.mjs:296-412` contém os 6 passos hoje inline.*

## 5. Paridade gh determinística (mata os `gh` crus) — FASE 2

**SFF-040** — O sistema deve expor leitura de issue por número (`github check issue <n>`): state, body, labels, milestone, assignees — inclusive issues fora do board. *Evidência L1: nenhum subcommand imprime body/state; internals prontos em `lib/github.mjs:608` (`findIssueWithMetadata`) e `:482-532` (`resolveIssueRef` off-board).*

**SFF-041** — `sync update-desc` deve aceitar referência determinística `#N`/`N` e funcionar para issues fora do board. *Evidência L2: `sync/update-desc.mjs:38` exige `--title` (substring) e `:82` usa `resolveIssueOrDraft` (só board).*

**SFF-042** — `sync pr` deve aceitar `--issue <n>` e `--closes "#A,#B"` desacoplados do nome da branch; PR multi-issue deve emitir um `Closes #` por issue. *Evidência L3/TEMA 6: `sync/pr.mjs:47` (regex da branch), `:53` (um único `Closes #`), `:113-122` (erro sem issue).*

**SFF-043** — O sistema deve ter caminho sancionado para PR de docs sem issue dona (generalizar `spec-pr` ou flag explícita no `sync pr`), já que o lock proíbe `gh pr create`. *Evidência L4: `sync/spec-pr.mjs:90-100` exige pasta-spec resolvível.*

**SFF-044** — `sync journal` deve aceitar `--body-file` além de `--text`, via helper comum texto|arquivo compartilhado com `sync comment` (DRY). *Evidência L6: `sync/journal.mjs:43-57` só aceita inline; `sync/comment.mjs:72-90` já tem o padrão.*

**SFF-045** — O contrato de plugin deve ganhar campo declarativo `flags` (nome, tipo, descrição, obrigatoriedade), renderizado no `--help` e validado pelo validator. *Evidência L5: `bin/prismanage.mjs:84-104` só imprime description/usage; `_engine/discover.mjs:237-247` não extrai flags.*

## 6. Ambiente & DX — FASE 3

**SFF-050** — `agent sync remove` deve comparar a branch contra `origin/<integrationBranch>` (após fetch, ou via merge-base), nunca contra o ref local possivelmente stale. *Evidência TEMA 4: `agent/sync/remove.mjs:65-73` usa `aheadBehind(ctx, branch, cfg.integrationBranch)` local; ao vivo 2026-07-17 acusou "2 commits não integrados" que eram o atraso do master local.*

**SFF-051** — Workflows não devem pinar modelos (`model:`) — herdam o modelo da sessão (backends não-Anthropic como glm-5.2 quebram com `Unknown Model`). *Evidência TEMA 5: `templates/claude/workflows/agent-task.mjs:84` (`model: 'sonnet'`) e `:141` (`model: 'opus'`).*

**SFF-052** — Workflows/templates não devem hardcodear paths de projeto (ex.: `cd app && npx tsc`) — o gate de typecheck/teste vem do config do repo alvo. *Evidência TEMA 5: `templates/claude/workflows/agent-task.mjs:68`.*

**SFF-053** — Blocos ```gates gerados ou documentados devem ser Windows-safe (`cd packages/cli && node --test test/<arquivo>.mjs`; nunca `node --test <diretório>` nem paths unix). *Evidência TEMA 8: memória `gate-node-test-dir-quebra-windows`.*

**SFF-054** — TODO caminho de remoção de worktree deve desvincular junctions/symlinks de node_modules ANTES do `git worktree remove` (nunca apagar o node_modules real). *Evidência TEMA 8: memória `worktree-dir-locked-windows`; data-loss no PR #72; `agent sync remove/finish/prune` devem compartilhar o unlink.*

**SFF-055** — O CLI global deve resolver config/plugins do cwd da worktree de forma consistente com o bin local (`node packages/cli/bin/prismanage.mjs`). *Evidência TEMA 9: memória `prismanage-local-vs-global-bin`.*

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| SFF-001..006 | estado canônico | `src/github/lib/queries.mjs`, `check/context.mjs`, `check/playbook.mjs`, `check/queue.mjs`, `sync/start.mjs` |
| SFF-010..012 | reconcile determinístico | `src/github/lib/reconcile.mjs`, `sync/done.mjs`, `sync/reconcile.mjs` |
| SFF-020..024 | hooks precisos | `templates/claude/hooks/*.mjs`, `templates/claude/hooks/lib/` (novo) |
| SFF-030..032 | start worktree-first | `src/github/sync/start.mjs`, `src/agent/sync/start.mjs`, `src/agent/lib/` |
| SFF-040..045 | paridade gh | `src/github/check/issue.mjs` (novo), `sync/update-desc.mjs`, `sync/pr.mjs`, `sync/spec-pr.mjs`, `sync/journal.mjs`, `bin/prismanage.mjs`, `_engine/{discover,validate}.mjs` |
| SFF-050..055 | ambiente & DX | `src/agent/sync/remove.mjs`, `templates/claude/workflows/agent-task.mjs`, `src/agent/lib/`, engine/bin |

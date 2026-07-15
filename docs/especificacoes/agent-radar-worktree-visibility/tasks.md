---
feature: "agent-radar-worktree-visibility"
type: tasks
title: "Radar de sessões — visibilidade das worktrees do Claude Code — Tasks"
status: draft        # draft | not-started | in-progress | blocked | shipped | done
updated: "2026-07-15" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
prefix: "RAD"   # prefixo EARS
aliases: ["agent-radar-worktree-visibility-tasks"]
cssclasses: [spec, spec-tasks]
tags: [spec, tasks]
---
# Tasks — Radar de sessões — visibilidade das worktrees do Claude Code

Plano de implementação em **grupos de tarefa (TG)**, em ordem de dependência, cada um
mapeado a IDs `RAD-NNN` do [ears.md](ears.md). Caminhos relativos a `packages/cli/`.

**Referências:** [prd.md](prd.md) · [ears.md](ears.md) · [status.md](status.md)

## Modelo de execução — waves por grupo de tarefa

Cada **TG** passa por 3 waves antes do próximo começar:
1. **Wave 1 — Teste:** escreve os testes a partir do EARS; devem falhar (impl ausente).
2. **Wave 2 — Implementação:** lê os testes + spec, implementa, roda a suite até verde.
3. **Wave 3 — Revisão:** revisa o diff do grupo; corrige bloqueadores e re-roda.

Ao final: **Wave final — dois checkers em paralelo:** anti-pattern + bugs.

> **Commits semânticos graduais:** um commit por TG após a Wave 3 passar. Atualize o
> [status.md](status.md) a cada TG. Suite: `cd packages/cli && node --test`.

### Legenda de status
`[ ]` pendente · `[~]` em progresso · `[x]` concluído · `[!]` bloqueado

---

## Pré-requisitos / correções de spec
<!-- Nenhum bloqueador externo: mudança 100% local ao pacote CLI, sem rede, sem token. -->
Nenhum. Validar sempre com o bin LOCAL (`node packages/cli/bin/prismanage.mjs ...`), nunca o
global (memória do repo: o global não vê a worktree).

## FASE 1 — Fundação (ancoragem + classificação pura)

### TG-01 — Ancoragem na worktree principal  ·  EARS: RAD-002
**Arquivos:** `src/agent/lib/worktree.mjs`, novo `test/agent-sessions.test.mjs`
- [ ] **Test:** repo temp com worktree vinculada; `worktreesRoot`/`claudeWorktreesRoot`/`gatherGcInput` com `ctx.paths.root` apontando para a VINCULADA devolvem os mesmos paths/inventário que da principal; fallback: dir sem repo git → `ctx.paths.root` (comportamento atual preservado)
- [ ] **Impl:** `mainWorktreePath(ctx)` = `listWorktrees(ctx)[0]?.path ?? ctx.paths.root`; `worktreesRoot()` e `claudeWorktreesRoot()` passam a ancorar nele (registry e guarda de escopo do prune herdam de graça)
- [ ] **Review:** nenhum caminho de descoberta restante ancorado em `ctx.paths.root` direto; testes existentes (`agent-sync-prune`, `detach`, `session`) continuam verdes (neles principal == cwd)

### TG-02 — KIND `claude-session` na reconciliação pura  ·  EARS: RAD-007, RAD-008
**Arquivos:** `src/agent/lib/worktrees.mjs`, `src/agent/lib/worktree.mjs` (`gatherGcInput`), `test/agent-worktrees-reconcile.test.mjs`
- [ ] **Test:** worktree real com `root: 'claude'` e branch `worktree-x` → kind `claude-session` (não `orphan-untracked-worktree`); `claude-session` ∉ `PRUNABLE_KINDS`; branch em `mergedBranches` → reason contém anotação de encerramento manual; worktree sob `worktrees/` com branch fora de `agent/*` PERMANECE `orphan-untracked-worktree`
- [ ] **Impl:** `KIND.CLAUDE_SESSION = 'claude-session'`; regra na etapa 1 de `reconcileWorktrees` (root claude + branch não-`agent/*`); `gatherGcInput` calcula merged também para branches não-`agent/*` das worktrees reais
- [ ] **Review:** função permanece PURA (zero fs/git); `PRUNABLE_KINDS` inalterado

## FASE 2 — Helper unificado

### TG-03 — `listSessions(ctx)` (fonte única)  ·  EARS: RAD-001, RAD-006
**Arquivos:** `src/agent/lib/worktree.mjs`, `test/agent-sessions.test.mjs`
- [ ] **Test:** repo temp com 1 agente `agent/a` + 1 worktree em `.claude/worktrees/b` (branch `worktree-b`) → 2 entradas com `source`/`id` corretos; nome = branch sem prefixo `worktree-` (fallback basename); claude session detached (branch null) → entra sem lançar e `agentFiles` devolve só não-commitados; colisão de nome `agent/x` vs `worktree-x` → dois `id` distintos
- [ ] **Impl:** `listSessions(ctx)` = `listAgents(ctx)` estampado `source:'prismanage'`/`id:'agent/<n>'` + worktrees reais sob `claudeWorktreesRoot(ctx)` como `source:'claude-code'`/`id:'claude/<n>'` (`base` = branch de integração, `orphan:false`); guard em `agentFiles` para `branch` nula; `detectOverlaps` chaveia por `id` (exibe `name`)
- [ ] **Review:** `listAgents` intocado em contrato (RAD-011); nenhuma chamada de rede; claude sessions NUNCA entram no registry
Depende de: TG-01

## FASE 3 — Consumidores (radar + fronteira destrutiva)

### TG-04 — `check list` + `prune`: sessão ativa, não debris  ·  EARS: RAD-003, RAD-011
**Arquivos:** `src/agent/check/list.mjs`, `src/agent/sync/prune.mjs`, `test/agent-sync-prune.test.mjs`
- [ ] **Test:** com worktree em `.claude/worktrees/`, `check list` lista a sessão (tag `claude-code`) no array `agents` e NÃO na seção debris; `message` contém `agente(s) ativo`; `sync prune` reporta claude-session como intocada e não a remove (nem com `--dry-run` sugerindo)
- [ ] **Impl:** `check list` consome `listSessions()`; debris = kinds ∉ {`active`, `claude-session`}; prune agrupa `claude-session` com `active` no relato
- [ ] **Review:** JSON aditivo (campo `source`); os 3 testes pré-existentes de `check list` no `agent-sync-prune.test.mjs` continuam verdes
Depende de: TG-02, TG-03

### TG-05 — `check status`: radar unificado + resolução de alvo  ·  EARS: RAD-004, RAD-005
**Arquivos:** `src/agent/check/status.mjs`, `test/agent-sessions.test.mjs`
- [ ] **Test:** arquivo tocado por `agent/a` e por `worktree-b` → aparece em `overlaps` com os dois; `check status <name>` resolve claude session; `check status agent/x` e `claude/x` resolvem qualificado; nome ambíguo → `ok:false` com candidatos no `fix_hint`
- [ ] **Impl:** trocar `listAgents()` por `listSessions()`; lookup por `name` OU `id` com detecção de ambiguidade
- [ ] **Review:** zero filtro de branch/path reimplementado no check (tudo vem do helper)
Depende de: TG-03

### TG-06 — `check session`: resumo de sessões  ·  EARS: RAD-009
**Arquivos:** `src/agent/check/session.mjs`, `test/session.test.mjs`
- [ ] **Test:** payload contém `sessions: { prismanage, claude }` nos caminhos ok e não-ok; contagens batem com o fixture
- [ ] **Impl:** somar por `source` a partir de `listSessions()`; campo aditivo no retorno
- [ ] **Review:** degradação graciosa preservada (não-repo → ok sem `sessions` ou zeros; nunca lança)
Depende de: TG-03

### TG-07 — `sync remove`: recusa sessão claude-code  ·  EARS: RAD-010, RAD-011
**Arquivos:** `src/agent/sync/remove.mjs`, `test/agent-sessions.test.mjs`
- [ ] **Test:** `remove <nome-de-claude-session>` → `ok:false`, mensagem cita Claude Code e `git worktree remove`; worktree/branch/registry intactos; `remove <agente>` segue funcionando
- [ ] **Impl:** manter `listAgents()` como fonte do teardown; quando não achar, consultar `listSessions()` só para diagnosticar e recusar com mensagem específica
- [ ] **Review:** nenhum caminho destrutivo alcança worktree fora de `worktrees/`
Depende de: TG-03

---

## Wave final — dois checkers
- [ ] **Anti-pattern checker** (`src/agent/`): nenhum check reimplementa descoberta de worktree (grep por `startsWith(cfg.branchPrefix)` fora de `lib/`); nenhum literal `.claude/worktrees` fora de `worktree.mjs`
- [ ] **Bugs checker** (`src/agent/` + arquivos tocados): paths Windows (case-insensitive, `path.sep`), branch nula, repo sem worktrees, registry ausente

## Definition of Done (feature)
- [ ] Todo requisito `RAD-NNN` do ears.md coberto por teste
- [ ] `cd packages/cli && node --test` verde · sem regressão
- [ ] Teste de **integração** ponta-a-ponta: repo temp com worktree prismanage + worktree Claude Code tocando o mesmo arquivo → `check status` acusa a colisão (RAD-004 é o coração da feature)
- [ ] Validação manual com o bin local: `node packages/cli/bin/prismanage.mjs agent check list --json` de DENTRO de uma worktree `.claude/worktrees/` mostra as duas famílias de sessão
- [ ] `status.md` atualizado e `decisions.md` registra as decisões tomadas

## Rastreabilidade TG → EARS → arquivos

| TG | EARS | Arquivos | Pronto p/ buildar |
|----|------|----------|-------------------|
| TG-01 | RAD-002 | `src/agent/lib/worktree.mjs` | ✅ agora |
| TG-02 | RAD-007, RAD-008 | `src/agent/lib/worktrees.mjs`, `src/agent/lib/worktree.mjs` | ✅ agora |
| TG-03 | RAD-001, RAD-006 | `src/agent/lib/worktree.mjs` | ✅ após TG-01 |
| TG-04 | RAD-003, RAD-011 | `src/agent/check/list.mjs`, `src/agent/sync/prune.mjs` | ✅ após TG-02+03 |
| TG-05 | RAD-004, RAD-005 | `src/agent/check/status.mjs` | ✅ após TG-03 |
| TG-06 | RAD-009 | `src/agent/check/session.mjs` | ✅ após TG-03 |
| TG-07 | RAD-010, RAD-011 | `src/agent/sync/remove.mjs` | ✅ após TG-03 |

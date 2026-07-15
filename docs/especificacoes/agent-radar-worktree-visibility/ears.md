---
feature: "agent-radar-worktree-visibility"
type: ears
title: "Radar de sessões — visibilidade das worktrees do Claude Code — EARS"
updated: "2026-07-15" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda)
prefix: "RAD"   # prefixo dos requisitos
aliases: ["agent-radar-worktree-visibility-ears"]
cssclasses: [spec, spec-ears]
tags: [spec, requirements]
---

# EARS — Radar de sessões — visibilidade das worktrees do Claude Code

Requisitos numerados e testáveis derivados do [prd.md](prd.md). Prefixo `RAD`.
Caminhos relativos a `packages/cli/`.

## 1. Helper único de descoberta

**RAD-001** — O sistema deve expor um helper único de descoberta de sessões
(`listSessions(ctx)` em `src/agent/lib/worktree.mjs`) que enumera tanto os agentes do
prismanage (branch `agent/*`, hoje via `listAgents`) quanto as sessões do Claude Code
(worktrees git reais sob `<principal>/.claude/worktrees/`, qualquer branch), cada entrada
carregando `source: 'prismanage' | 'claude-code'` e um `id` único por source
(`agent/<nome>` | `claude/<nome>`); nenhum check reimplementa filtro de branch/path próprio.

**RAD-002** — O sistema deve ancorar toda descoberta de worktrees (`listSessions`,
`gatherGcInput`, `worktreesRoot`, `claudeWorktreesRoot` e a guarda de escopo do prune) na
worktree PRINCIPAL do repositório (primeira entrada de `git worktree list --porcelain`, com
fallback para `ctx.paths.root` quando não houver repo git); QUANDO executada de dentro de
uma worktree vinculada, a descoberta deve produzir o MESMO inventário (mesmos
items/summary) que a execução a partir da worktree principal.

## 2. Radar de colisão (checks)

**RAD-003** — QUANDO existe uma worktree git real em `.claude/worktrees/`, o sistema deve
listá-la em `agent check list` como sessão ativa identificada como `claude-code` (no array
`agents` do JSON e nos `details` humanos), e NÃO como item de limpeza (debris).

**RAD-004** — QUANDO um mesmo arquivo é tocado por uma worktree de `worktrees/` (branch
`agent/*`) E por uma worktree de `.claude/worktrees/` (branch `worktree-*`), o sistema deve
reportar esse arquivo em `overlaps` de `agent check status` (sem argumento), com os dois
participantes identificados.

**RAD-005** — QUANDO `agent check status <alvo>` recebe um alvo, o sistema deve resolvê-lo
por `name` OU por `id` qualificado (`agent/<nome>` | `claude/<nome>`); SE o `name` for
ambíguo entre sources, o sistema deve falhar (`ok: false`) listando os candidatos
qualificados no `fix_hint`, sem escolher silenciosamente.

**RAD-006** — SE uma sessão claude-code está com HEAD destacado (sem branch), o sistema
deve calcular os arquivos tocados (`agentFiles`) considerando apenas as mudanças
não-commitadas da worktree — nunca lançar exceção nem tentar `git diff base...branch` com
branch nula.

**RAD-007** — O sistema deve classificar em `reconcileWorktrees` toda worktree git real sob
`.claude/worktrees/` cuja branch está fora da convenção `agent/*` como um KIND próprio
`claude-session` (novo em `src/agent/lib/worktrees.mjs`), que NUNCA integra
`PRUNABLE_KINDS`; `agent sync prune` nunca a remove (a guarda de escopo
`isInsideWorktreeRoots` permanece como defesa em profundidade) e a reporta como intocada,
não como aviso de resíduo.

**RAD-008** — SE a branch de uma sessão claude-code já foi absorvida na branch de
integração (mesmo critério de merged usado para `agent/*` em `gatherGcInput`), o sistema
deve anotar na `reason` da classificação que a sessão é candidata a encerramento manual —
sem remover nada automaticamente.

**RAD-009** — QUANDO `agent check session` executa em um repositório git, o sistema deve
reportar no payload JSON um resumo das sessões ativas por source
(`sessions: { prismanage: <n>, claude: <n> }`), obtido do MESMO helper `listSessions`
(fonte única), tanto no caminho `ok: true` quanto no `ok: false`.

## 3. Fronteira destrutiva

**RAD-010** — SE `agent sync remove <nome>` recebe um nome que não é agente prismanage mas
resolve para uma sessão claude-code existente, o sistema deve recusar (`ok: false`) com
mensagem explicando que a worktree pertence ao Claude Code (encerrar pela própria sessão ou
`git worktree remove` manual), sem tocar worktree, branch ou registry.

## 4. Compatibilidade

**RAD-011** — O sistema deve preservar os consumidores atuais: `listAgents(ctx)` mantém o
contrato existente (campos aditivos permitidos; os fluxos destrutivos
`sync remove/finish/merge` seguem consumindo só agentes `agent/*`); a `message` de
`agent check list` preserva a substring literal `agente(s) ativo` (contrato de scraping do
hook `templates/claude/hooks/session-rehydrate.mjs`, linha ~58); a suite `node --test` do
pacote permanece verde.

---

## Rastreabilidade

| Requisito | Domínio | Arquivo(s) afetado(s) |
|---|---|---|
| RAD-001 | Descoberta unificada | `src/agent/lib/worktree.mjs` |
| RAD-002 | Ancoragem na principal | `src/agent/lib/worktree.mjs`, `src/agent/sync/prune.mjs` |
| RAD-003 | check list | `src/agent/check/list.mjs` |
| RAD-004..006 | check status / radar | `src/agent/check/status.mjs`, `src/agent/lib/worktree.mjs` |
| RAD-007..008 | GC / classificação pura | `src/agent/lib/worktrees.mjs`, `src/agent/lib/worktree.mjs`, `src/agent/sync/prune.mjs` |
| RAD-009 | check session | `src/agent/check/session.mjs` |
| RAD-010 | sync remove (guarda) | `src/agent/sync/remove.mjs` |
| RAD-011 | Compatibilidade | todos acima + `templates/claude/hooks/session-rehydrate.mjs` (só leitura) |

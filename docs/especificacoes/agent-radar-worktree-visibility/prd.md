---
feature: "agent-radar-worktree-visibility"
type: prd
title: "Radar de sessões — visibilidade das worktrees do Claude Code — PRD"
status: draft        # draft | not-started | in-progress | blocked | shipped | done
owner: "matheusmaiberg"     # decisor de produto/negócio
updated: "2026-07-15" # YYYY-MM-DD (última edição)
created: "2026-07-15" # YYYY-MM-DD (não muda; idade real da spec p/ Dataview)
scope: "packages/cli/src/agent/... + packages/cli/test/..."
aliases: ["agent-radar-worktree-visibility-prd"]
cssclasses: [spec, spec-prd]
tags: [spec, prd]
---

# PRD — Radar de sessões — visibilidade das worktrees do Claude Code

## 1. Problema e contexto

O prismanage tem um radar de colisão multi-sessão (`agent check list`, `agent check status`,
`agent check session`) que detecta agentes ativos (worktrees git) e cruza os arquivos tocados
por cada um para alertar risco de conflito de merge. **Esse radar é cego para as worktrees
criadas pelo Claude Code** em `.claude/worktrees/` (branches `worktree-<nome>`, criadas pelo
harness via `EnterWorktree`/`--worktree`): ele só reconhece como "agente" quem tem branch
`agent/<nome>` (criada por `agent sync start`, worktree em `worktrees/<nome>`).

**Evidência reproduzida (2026-07-15, este repo):** `git worktree list` mostrava 7 worktrees
vinculadas, entre elas `.claude/worktrees/sync-fluxo-fixes` (branch `worktree-sync-fluxo-fixes`,
ativa, `locked`, ~10 arquivos tocados) e `worktrees/issue-51` (branch `agent/issue-51`).
`prismanage agent check list` e `agent check status` reportaram **apenas** os agentes `agent/*`
— a worktree do Claude Code não apareceu no radar. Se as duas sessões tocassem os mesmos
arquivos, o prismanage **não alertaria**: a worktree do Claude Code é um "agente fantasma".

O problema é dobrado por um **segundo bug de ancoragem**: toda a descoberta (roots do GC,
registry) é ancorada em `ctx.paths.root` (o cwd-root do processo). Rodando o CLI de DENTRO de
uma worktree vinculada — exatamente onde as sessões do Claude Code rodam — os roots
`worktrees/` e `.claude/worktrees/` resolvem para dentro da worktree vinculada, e o GC
(`reconcileGc`) devolve `items: []` (reproduzido: `gc.summary = {}` de dentro da worktree; da
principal, `{"orphan-untracked-worktree":5,"active":2}`). Efeito colateral observável no
próprio repo: `agent sync start` rodado de dentro de uma worktree criou worktrees ANINHADAS
(`worktrees/docs-workflow/worktrees/corrupt-test` etc.).

A consciência dos dois diretórios JÁ existe em um ponto do código: o GC
(`agent sync prune` + a seção "debris" de `agent check list`) varre `worktrees/` E
`.claude/worktrees/` via `gatherGcInput()`/`claudeWorktreesRoot()` — mas (a) classifica uma
sessão VIVA do Claude Code como `orphan-untracked-worktree` ("item de limpeza", semanticamente
errado) e (b) essa consciência nunca foi propagada para o radar de colisão.

## 2. Objetivos e não-objetivos

**Objetivos (critério de sucesso mensurável):**
1. `agent check list` lista worktrees do Claude Code como **sessões ativas** (tag
   `claude-code`), não como resíduo de limpeza. — verificável rodando o comando com uma
   worktree em `.claude/worktrees/` presente.
2. `agent check status` inclui essas sessões no radar: arquivo tocado por uma worktree de
   `worktrees/` E por uma de `.claude/worktrees/` aparece em `overlaps`. — verificável por
   teste de integração com repo temporário.
3. Descoberta ancorada na worktree **principal** do repo: rodar qualquer check de dentro de
   uma worktree vinculada produz o MESMO inventário que rodar da principal.
4. Fonte única: os três checks e o GC consomem o mesmo helper de descoberta — nenhum comando
   reimplementa filtro de branch/path.
5. Zero regressão nos consumidores atuais: suite `node --test` verde; o hook
   `session-rehydrate` (que greppa o literal `agente(s) ativo` no output de `check list`)
   continua funcionando.

**Não-objetivos (⛔):**
- ⛔ Gerenciar o ciclo de vida das worktrees do Claude Code (criar/remover/finish/merge) —
  elas pertencem ao harness; o prismanage só as **enxerga**.
- ⛔ Resolver o deadlock do `agent sync start` com os gates do pretool-guard (fricção
  conhecida, outra spec).
- ⛔ Registrar worktrees do Claude Code no `.registry.json` (ver decisions.md D-01,
  alternativa rejeitada).
- ⛔ Mostrar o "nome amigável" da UI do Claude Code (ex.: "fix-github-sync-flow") — ele não é
  um objeto git; o radar mostra o objeto real (branch `worktree-<nome>` / basename do path).
- ⛔ Mudar onde `agent sync start` CRIA worktrees (a re-ancoragem cobre a descoberta e os
  paths derivados de `worktreesRoot()`; revisar o fluxo de criação fim-a-fim é follow-up).

## 3. Estado atual (factual, com base no código)

Caminhos relativos a `packages/cli/`:

- **`src/agent/lib/worktree.mjs`** — helpers do domínio `agent` (única "fonte" de descoberta
  hoje, mas com dois olhos fechados):
  - `listAgents(ctx)` (linha ~152): reconcilia `git worktree list` + registry, **filtrando por
    `wt.branch.startsWith(cfg.branchPrefix)`** (`agent/` por default). Branch
    `worktree-<nome>` nunca passa → sessão Claude Code invisível.
  - `claudeWorktreesRoot(ctx)` (linha ~87): `join(ctx.paths.root, '.claude', 'worktrees')` —
    a consciência do segundo path JÁ existe aqui, mas só o GC consome.
  - `worktreesRoot(ctx)` (linha ~68): `join(ctx.paths.root, <worktreesDir>)` — ancorado no
    cwd-root, não na worktree principal do repo.
  - `agentFiles(ctx, agent)` (linha ~222): committed (`git diff --name-only base...branch`) +
    não-commitados (`git status --porcelain` no path). Já funcionaria para uma sessão Claude
    Code (base = branch de integração) — só nunca recebe uma.
  - `detectOverlaps(ctx, agents)` (linha ~248): cruza `agentFiles` por `a.name`.
  - `gatherGcInput(ctx)` (linha ~446): coleta impura do GC — varre os DOIS roots
    (`scanWorktreeCandidateDirs(wtRoot)` + `scanWorktreeCandidateDirs(claudeRoot)`), mas
    ancorados em `ctx.paths.root`; `mergedBranches` só é calculado para branches `agent/*`.
- **`src/agent/lib/worktrees.mjs`** — `reconcileWorktrees()` (função PURA do GC): classifica
  worktree git real sob `.claude/worktrees/` sem branch `agent/*` como
  `KIND.ORPHAN_UNTRACKED_WORKTREE` (linha ~197-210) — warn-only (não prunável), mas rotulada
  "item de limpeza" mesmo sendo uma sessão viva.
- **`src/agent/check/list.mjs`** — consome `listAgents()` (só `agent/*`) + `reconcileGc()`;
  a sessão Claude Code, quando visível (só rodando da principal), sai na seção
  "⚠ item(ns) de limpeza".
- **`src/agent/check/status.mjs`** — radar de colisão: consome SÓ `listAgents()` →
  `agentFiles`/`detectOverlaps`. Cego total para `.claude/worktrees/`.
- **`src/agent/check/session.mjs`** — usa `listWorktrees(ctx)` direto só para decidir
  principal-vs-isolada; não inventaria as outras sessões.
- **`src/agent/sync/prune.mjs`** — GC destrutivo com guarda de escopo
  (`isInsideWorktreeRoots`, linha ~50) sobre os dois roots; nunca apaga worktree git real.
- **`src/agent/sync/remove.mjs`** — consome `listAgents()` para achar o alvo do teardown
  (destrutivo: worktree + branch + registry).
- **`src/lib/git.mjs`** — `listWorktrees(cwd)` parseia `git worktree list --porcelain`; a
  PRIMEIRA entrada é sempre a worktree principal (garantia do git; `check/session.mjs`
  linha ~52 já se apoia nisso).
- **`templates/claude/hooks/session-rehydrate.mjs`** (linha ~57-59) — greppa a linha contendo
  o literal `agente(s) ativo` no stdout de `agent check list` (contrato de compatibilidade).
- **Testes existentes:** `test/agent-worktrees-reconcile.test.mjs` (reconcile puro),
  `test/agent-sync-prune.test.mjs` (GC integração, inclui `check list` debris).

**Reprodução registrada (deste repo, 2026-07-15):**
- De dentro de `.claude/worktrees/<x>`: `agent check list --json` → `agents` só `agent/*`,
  `gc: { items: [], summary: {} }` (GC cego por ancoragem).
- Da principal: `agents` idem; `gc.items` inclui `orphan-untracked-worktree` para
  `worktree-sync-fluxo-fixes` e `worktree-agent-a0273ab6ee4e6cd0b` (root `claude`) — sessões
  vivas rotuladas como limpeza.

## 4. Solução proposta

**Centralizar a descoberta num helper único, ancorado na worktree principal, e fazer os
checks consumirem esse helper** (padrão a espelhar: a dupla coleta-impura/classificação-pura
`gatherGcInput()` → `reconcileWorktrees()` que o GC já usa).

1. **`mainWorktreePath(ctx)`** (novo, em `src/agent/lib/worktree.mjs`): primeira entrada de
   `listWorktrees(ctx)`; fallback `ctx.paths.root` se o parse falhar/não for repo git.
   `worktreesRoot(ctx)` e `claudeWorktreesRoot(ctx)` passam a ancorar nele (e, por
   consequência, registry e GC). Rodar de qualquer worktree = mesmo inventário.
2. **`listSessions(ctx)`** (novo, mesmo arquivo): união de
   (a) `listAgents(ctx)` — cada entrada ganha `source: 'prismanage'` e `id: 'agent/<nome>'`;
   (b) worktrees git reais sob `claudeWorktreesRoot(ctx)` — entrada
   `{ source: 'claude-code', id: 'claude/<nome>', name, branch, path, head,
   base: integrationBranch, task: '', createdAt: null, orphan: false }`, onde `name` =
   branch sem o prefixo `worktree-` (ou `basename(path)` se detached/sem o prefixo).
   `listAgents()` permanece exportado com contrato inalterado (campo aditivo permitido) —
   os fluxos DESTRUTIVOS (`sync remove/finish/merge`) continuam consumindo só ele.
3. **`KIND.CLAUDE_SESSION`** (novo, em `src/agent/lib/worktrees.mjs`): worktree git real com
   `root === 'claude'` e branch fora de `agent/*` classifica como `claude-session` (nunca em
   `PRUNABLE_KINDS`), com reason "sessão do Claude Code — não é resíduo". Se a branch já foi
   absorvida na integração, a reason anota "candidata a encerramento manual".
4. **Consumidores:** `check/list` e `check/status` trocam `listAgents()` por
   `listSessions()`; `check/list` deixa de listar `claude-session` como debris;
   `check/session` ganha um resumo `sessions: { prismanage, claude }` no payload;
   `sync/remove` recusa nome que resolve para sessão `claude-code` (mensagem explicativa,
   sem tocar nada); `sync/prune` reporta `claude-session` como "intocada" (igual `active`).

## 5. Requisitos

Funcionais e não-funcionais numerados e testáveis: ver [ears.md](ears.md) (prefixo `RAD`).
Não-funcionais chave: zero chamada de rede nova; custo O(nº de worktrees) em git spawns;
compatibilidade de output (substring `agente(s) ativo` preservada em `check list`).

## 6. Decisões pendentes (💬)

Nenhuma bloqueante. Decisões tomadas registradas em [decisions.md](decisions.md)
(D-01 helper único, D-02 ancoragem na principal, D-03 KIND novo nunca prunável).

## 7. Fases de entrega

Fase única (additiva, sem afetar produção de terceiros — o CLI é a produção). Ordem de TGs em
[tasks.md](tasks.md): fundação (ancoragem + classificação pura) → helper unificado →
consumidores (list/status/session/remove/prune).

## 8. Riscos e mitigações

| Risco | Mitigação |
|---|---|
| Mudar `worktreesRoot()` para ancorar na principal altera onde o registry é lido/escrito quando o CLI roda de worktree vinculada | É o comportamento CORRETO (um registry por repo, não por worktree); testes existentes criam repos temp onde principal == cwd (sem mudança); teste novo cobre o caso vinculado |
| `sync remove`/`finish` apagarem worktree do Claude Code por engano | Fluxos destrutivos continuam em `listAgents()` (só `agent/*`); `remove` ganha recusa explícita (RAD-010); `claude-session` fora de `PRUNABLE_KINDS` (RAD-007) |
| Quebrar o scraping do hook `session-rehydrate` | Invariante RAD-011: substring `agente(s) ativo` preservada na message de `check list`; sufixo aditivo para sessões claude-code |
| Colisão de `name` entre um agente `agent/x` e uma sessão `worktree-x` | `id` único por source (`agent/x` vs `claude/x`); `detectOverlaps` chaveia por `id`; lookup ambíguo em `check status <alvo>` falha listando candidatos (RAD-005) |
| Sessão claude-code com HEAD destacado (branch null) quebrar `agentFiles` | Guard: sem branch, só arquivos não-commitados entram no radar (RAD-006) |
| `git worktree list` falhar (não é repo) | `mainWorktreePath` degrada para `ctx.paths.root` — comportamento atual preservado |

---
**Relacionados:** [ears.md](ears.md) · [tasks.md](tasks.md) · [status.md](status.md) · [decisions.md](decisions.md) · [context.md](context.md)

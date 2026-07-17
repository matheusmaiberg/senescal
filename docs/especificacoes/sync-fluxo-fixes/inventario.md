# Inventário de falhas — sync-fluxo-fixes (cópia versionada canônica)

> Migrado de C:/tmp/prismanage-bugfix-handoff.md em 2026-07-17. A partir daqui, ESTE arquivo é a referência; o de C:/tmp é histórico local.

# Briefing — Corrigir as falhas conhecidas do prismanage

> Prompt de handoff para o agente de resolução de bugs. Cole isto no início da sessão de correção.

## Sua missão

O **prismanage** promete um pipeline determinístico (issue → branch → implementação → PR → review → merge) com board, review assinado e diário sincronizados — sem que o usuário precise lembrar de nada. Na prática, uma série de **falhas e atritos chega ao orquestrador/usuário**, minando essa promessa.

**Tese que guia seu trabalho:** _nenhum dos casos abaixo deveria chegar ao usuário._ O prismanage deve resolvê-los automaticamente. Para cada item, corrija a **causa-raiz** para que a categoria de problema deixe de existir (não apenas adicione um workaround). Priorize por frequência/severidade, não por ordem de lista.

## Como desenvolver e testar (constraints — respeitar)

- Monorepo **pnpm**. O CLI é o pacote `prismanage` em `packages/cli/`. Templates em `packages/cli/templates/`. Config em `.prismanage/config.json`. Hooks do Claude em `.claude/hooks/`. Workflows em `.claude/workflows/`.
- Rode o CLI **local** para testar (o global pnpm nem sempre enxerga plugins/config da worktree): `node packages/cli/bin/prismanage.mjs <domain> <action> <subcommand>`.
- **pnpm obrigatório** (npm/yarn/bun bloqueados por hook). `pnpm install`, `pnpm --filter prismanage <cmd>`, `pnpm exec`.
- Invariantes do repo: branch base **`master`**; PRs via `prismanage github sync pr`; merge **normal** (nunca squash); Conventional Commits; stage **por arquivo** (nunca `git add -A`); nunca `--no-verify`.
- Ambiente de runtime é **Windows** — todo gate/comando deve funcionar no Windows.
- Backend de LLM aqui é **glm-5.2**, NÃO Anthropic. Nenhum código pode assumir modelos Claude (sonnet/opus/fable/haiku).
- **Re-verifique cada item contra o código atual** antes de corrigir. Algumas observações vêm de memórias de sessões passadas (2–3 dias) e podem estar parcialmente stale — nesta sessão (2026-07-17) confirmamos, por exemplo, que os agents `.claude/agents/*.md` **já estão sem `model:`** (antes tinham). Confirme o estado real de cada alvo.

## Falhas conhecidas (por tema)

Cada item: **Sintoma · Causa-raiz · Esperado · Evidência · Onde mexer · Confiança.**

---

### TEMA 1 — State drift: pipeline não reflete o estado real da issue  [CRÍTICO · recorrente 2×]

- **Sintoma:** `prismanage github check context` mostra `Board: [In Progress] #N` e `prismanage github check playbook N` retorna ✓ executável, MAS a issue está **CLOSED** no GitHub há dias.
- **Causa-raiz:** a label `pipeline:*` (`implementing`/`review`/…) **não transiciona** para estado terminal quando a issue fecha (via PR merge com `Closes #N`, ou close manual). `check context`/`check playbook`/`check queue` leem a label/o campo do board, **não** o campo `state` canônico da issue.
- **Esperado:**
  1. Sempre que uma issue estiver CLOSED, o `check context` **não** a mostra como "In Progress" (mostra como done/fora-da-fila).
  2. `check queue` e `check playbook` **excluem** issues CLOSED.
  3. Ao fechar uma issue (`sync done`, webhook de PR merged, ou polling), o prismanage **transiciona/remove** a label `pipeline:*` órfã.
- **Evidência (ao vivo, 2026-07-17):** #95 está CLOSED desde 2026-07-15 (merge do PR #112/#159), mas o `check context` marcava `[In Progress] #95` e o `check playbook 95` dava ✓. O orquestrador criou worktree + disparou implementor, que parou ao checar `gh issue view 95 --json state`. Mesma #95 já havia causado o **PR #113 conflitante** em 2026-07-15 (outra sessão implementou por cima). _2ª ocorrência._
- **Onde mexer:** `packages/cli/src/github/` (state/labels), e os plugins `check context` / `check queue` / `check playbook`.
- **Critério de aceite objetivo:** dada uma issue CLOSED, `check context` não a lista como In Progress; `check queue --milestone N` não a inclui; `check playbook N` reporta "CLOSED" em vez de "executável". Adicionar teste de regressão.
- **Confiança:** ALTA (verificado ao vivo).

---

### TEMA 2 — Hooks com regex ingênuo sobre o comando bash inteiro (false positives)  [ALTO]

Três hooks aplicam regex sobre a **string crua** do comando. Literais que aparecem em `grep` patterns, `echo`, comentários ou **mensagens de commit** disparam bloqueio.

- **Casos confirmados:**
  - `pretool-prismanage-lock.mjs` bloqueia `gh pr create/merge`, `git push`, `git worktree add`, `gh issue create`. Útil — mas **também trava `git commit -m "…"` cuja mensagem contenha esses literais** (ex.: mensagem "usa gh pr merge para integrar").
  - `pretool-package-manager.mjs` bloqueia `npm`/`npx`. **Nesta sessão bloqueou** `grep -nE "…npx tsc…"` porque o _pattern_ continha a palavra "npx". False positive em literal de busca.
  - `pretool-guard.mjs` — ver TEMA 3.
- **Esperado:** os hooks devem distinguir o **verbo real** (comando efetivamente executado) de literais dentro de aspas, patterns de grep, echo ou comentários. _Parsear_ o comando (tokenizar, ignorar conteúdo entre aspas e após `#`/`echo`/`-m "…"`), não substring-match bruto.
- **Onde mexer:** `.claude/hooks/pretool-prismanage-lock.mjs`, `pretool-package-manager.mjs`, `pretool-guard.mjs`.
- **Confiança:** ALTA (lock e guard lidos no código; pnpm-hook false-positive reproduzido nesta sessão).

---

### TEMA 3 — Orquestração worktree/commit em deadlock  [ALTO]

- **Sintoma:** orquestrador no dir principal que segue o fluxo canônico do skill (`prismanage github sync start <n> → implementor → commit`) trava. Gate 1 do `pretool-guard` bloqueia verbos de sync em árvore suja; Gate 2 bloqueia `git commit`/`checkout -b` quando `behind>0` / protected / não-detached. Os dois gates formam **deadlock**.
- **Causa-raiz:** `github sync start` cria a feature branch **dentro do dir principal compartilhado**; o guard avalia sempre pelo cwd da sessão (o principal). O "workaround" hoje é evasão manual — `git -C <worktree> commit` (não casa a regex `\bgit\s+commit\b`) — ou ir direto pra worktree isolada via `agent sync start`.
- **Esperado:** o prismanage **nunca** deveria levar o orquestrador a um deadlock. `github sync start <n>` deveria, por padrão, criar a branch numa **worktree isolada/registrada** (como `agent sync start` faz), ou o guard deveria reconhecer a operação sancionada e liberar. O fluxo `sync start → implementor → commit → push → pr` do skill deve funcionar **sem** o truque do `git -C`.
- **Evidência:** memória `orchestrator-worktree-not-syncstart` (episódio #32 / PR #77).
- **Onde mexer:** `github sync start` (`packages/cli/src/github/sync/start.*`) + `pretool-guard.mjs`.
- **Confiança:** ALTA (hook lido no código + memória).

---

### TEMA 4 — `agent sync remove` compara contra o master LOCAL (stale)  [MÉDIO]

- **Sintoma:** `prismanage agent sync remove <nome>` recusa descartar uma worktree **sem commits novos**, alegando "N commits não integrados em master".
- **Causa-raiz:** compara a branch contra o `master` **local**, que pode estar atrás de `origin/master`. Worktrees do `agent sync start` nascem de `origin/master`; se o master local estiver stale, a diferença (origin à frente do local) é falsamente contada como "trabalho não integrado".
- **Evidência (ao vivo, 2026-07-17):** `agent/issue-95` == `origin/master` (zero commits novos; `git log origin/master..agent/issue-95` vazio), mas o `remove` achou "2 commits não integrados" — exatamente os 2 que o master local estava atrás. Precisei de `--force` após verificação manual.
- **Esperado:** comparar contra `origin/<integrationBranch>` (ou o merge-base correto), não o master local.
- **Onde mexer:** `packages/cli/src/agent/` (sync remove).
- **Confiança:** ALTA.

---

### TEMA 5 — Workflow `agent-task` quebrado em backends não-Anthropic + paths inexistentes  [ALTO]

- **Sintoma:** `Workflow({ name: 'agent-task' })` — o caminho canônico recomendado pelo skill para **delegação autônoma** — falha com `400 [1211][Unknown Model]` em glm-5.2.
- **Causa-raiz:** `.claude/workflows/agent-task.mjs` ancora modelos Claude em JS: linha 84 `{ model: 'sonnet' }` (executor) e 141 `{ model: 'opus' }` (bug-hunter). O fix #154 removeu `model:` dos **templates de agents**, mas **não** dos workflows (code path separada). Bônus: linha 68 referencia `cd app && npx tsc -b --noEmit`, que **não existe** neste repo (o layout é `packages/cli/`, não `app/`).
- **Esperado:** workflows **não** devem pinar modelos (herdam o da sessão); **não** devem hardcodear paths de projeto. O `agent-task` tem que funcionar neste repo como o skill anuncia.
- **Observação (re-verificar):** os agents vivos `.claude/agents/*.md` **já estão sem `model:`** (confirmado nesta sessão) — então native agents provavelmente funcionam em glm agora. Só o **workflow** continua quebrado.
- **Onde mexer:** `.claude/workflows/agent-task.mjs` (+ gerador, se houver em `packages/cli/templates/`).
- **Confiança:** ALTA (linhas 68/84/141 confirmadas por grep).

---

### TEMA 6 — `sync pr`: resolução de issue frágil + lock proíbe o fallback  [MÉDIO-ALTO]

- **Sintoma:** `prismanage github sync pr` recusa branches que não seguem o padrão `issue-<N>` (ex.: `agent/foo`). Para branch multi-issue ou sem número, o fallback natural seria `gh pr create` — mas o hook `pretool-prismanage-lock` **bloqueia** `gh pr create`. **Não há saída sancionada.**
- **Causa-raiz:** `sync pr` resolve a issue apenas pelo padrão do nome da branch ou por substring de título (ambíguo p/ múltiplas issues). Não aceita número de issue explícito. E o lockhook remove o fallback.
- **Esperado:** `sync pr --issue <n>` (ou `--close "#A,#B"`) aceitando referência **determinística por número**, desacoplada do nome da branch; e/ou o lock permitir `gh pr create` quando invocado pelo prismanage/sob contexto sancionado.
- **Evidência:** memórias `github-sync-pr-single-issue-branch`, `sync-pr-requires-issue`.
- **Onde mexer:** `packages/cli/src/github/sync/pr.*` + `.claude/hooks/pretool-prismanage-lock.mjs`.
- **Confiança:** MÉDIA (memórias; re-verificar).

---

### TEMA 7 — `sync done` fecha sub-issues em cascata por fuzzy-match de título  [MÉDIO]

- **Sintoma:** `sync done` num PR de spec/umbrella faz fuzzy-match do título da umbrella e **fecha sub-issues não implementadas** em cascata.
- **Esperado:** não auto-fechar issues que não estejam explicitamente referenciadas (`Closes #N`) no PR/commits. Para spec-PRs, o caminho seguro é `gh pr merge` (workaround manual hoje).
- **Evidência:** memória `sync-done-spec-pr-closes-umbrella-subissues`.
- **Onde mexer:** `packages/cli/src/github/sync/done.*`.
- **Confiança:** MÉDIA.

---

### TEMA 8 — Windows: worktrees, junctions de node_modules e gates  [MÉDIO]

- **Gates com path quebram no Windows:** o literal do bloco ```` ```gates ```` (`node --test <path>`) não roda em Windows; tem que virar `cd packages/cli && node --test`. Memória `gate-node-test-dir-quebra-windows`.
- **Worktree "in use"/EPERM:** é preciso `cd` pra fora em todos os shells; `prismanage agent sync prune` limpa casca vazia; **nunca `rm -rf`** uma worktree (apaga o `node_modules` real via junction — data-loss, PR #72). Memória `worktree-dir-locked-windows`.
- **node_modules junction:** `agent sync start` linka (bom — confirmado nesta sessão), e a remoção **desvincula o junction antes** do `git worktree remove` (também confirmado). Garantir que **todo** caminho de remoção faça o unlink.
- **Esperado:** gates gerados devem funcionar no Windows sem reescrita manual; lifecycle de worktree robusto em Windows.
- **Onde mexer:** geração de blocos gates; `packages/cli/src/agent/` (lifecycle Windows).
- **Confiança:** MÉDIA.

---

### TEMA 9 — CLI global vs local em worktree  [BAIXO]

- O `prismanage` global (npm `i -g` / pnpm) nem sempre enxerga plugins/config da worktree. Workaround: testar via `node packages/cli/bin/prismanage.mjs`. Memória `prismanage-local-vs-global-bin`.
- **Esperado:** o CLI global resolve config/plugins do cwd da worktree consistentemente, ou o skill/bin sempre usa o bin local.
- **Confiança:** MÉDIA.

---

## Priorização sugerida (por ROI)

1. **TEMA 1** (state drift) — CRÍTICO, recorrente, maior desperdício de ciclos. Corrija `check context/queue/playbook` a ler `state` canônico + transição de label ao fechar.
2. **TEMA 2** (hooks de regex ingênuo) — afeta _todo_ uso do CLI com false positives diários.
3. **TEMA 3** (deadlock worktree/commit) — torna o fluxo canônico do skill não-funcional sem evasão.
4. **TEMA 5** (workflow `agent-task`) — delegação autônoma quebrada em glm.
5. **TEMA 4, 6, 7, 8, 9** — papercuts (ordem por frequência percebida).

## Como executar a correção (método)

- Para cada tema, abra uma **issue-playbook** (`prismanage github make issue --title "…" --body-file … --milestone <ativo>`): com **estado atual parseado** (trechos de código reais), **especificação exata**, **critérios de aceite verificáveis** (comandos/testes), **gates** e **perguntas bloqueantes**.
- Comece pelo **TEMA 1**. Critério de aceite: dado issue CLOSED, `check context` não a mostra In Progress; `check queue`/`check playbook` a excluem; label `pipeline:*` transicionada. Adicione **teste de regressão** (é o bug que recaiu 2×).
- Para o **TEMA 2**, substitua substring-match por _parsing_ do comando (verb real, ignorando aspas/comentários/echo). Adicione testes unitários cobrindo: literal em mensagem de commit, literal em pattern de grep, verbo real no início.
- Respeite os invariantes do repo (master, PRs via prismanage, merge não-squash, Conventional Commits, stage por arquivo, pnpm, nunca `--no-verify`).
- Teste no **Windows**.
- Não remova barreiras de segurança sem repor proteção equivalente (os hooks existem por motivos reais — conflito de stash-pop, commits embaralhados, lockfile quebrado). O objetivo é _precisão_, não _afrouxar_.

## Fontes (memórias do projeto, para cross-check)

`orchestrator-worktree-not-syncstart` · `prismanage-local-vs-global-bin` · `pretool-lock-commit-message` · `prismanage-agents-broken-on-glm` · `recheck-issue-state-before-delegating` (TEMA 1) · `github-sync-pr-single-issue-branch` · `sync-pr-requires-issue` · `sync-done-spec-pr-closes-umbrella-subissues` · `gate-node-test-dir-quebra-windows` · `worktree-dir-locked-windows` · `sync-state-review-buggy` (503 + read:project — **já FIXED** em #145/#148, só confirme que não regrediu).

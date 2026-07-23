# Falhas do prismanage — inventário (append-only)

> Alvo determinístico das análises de fim-de-issue. Cada entrada = um comando que um
> agente precisou rodar como **git/gh CRU** (buraco na application layer) ou um comando
> prismanage que deu **resultado errado**. Métrica: se o lock hook bloqueia git/gh cru e
> não existe equivalente prismanage, é hole comprovado.

## Protocolo de análise — rodar no FIM da issue, ANTES do /clear
Subagente executa (idempotente):
1. **Fonte:** lê `.prismanage/git-gh-cru.log` (git/gh cru que o lock hook observou nesta sessão).
   _Até o log existir: revise a própria sessão._ Cada linha sem equivalente prismanage = 1 hole.
2. Soma comandos prismanage que erraram / deram resultado errado / exigiram workaround.
3. **Dedup por `<slug>`** contra as entradas abaixo — já existe → pula.
4. Cada achado NOVO → roda o comando de append.
5. Nada novo → não faz nada.

## Comando de append (o que o subagente roda)
Use o plugin — dedup por slug embutido (PR #193):

    prismanage tools make flaw --sev P1 --slug <slug> --titulo "..." \
      --onde "arquivo:linha" --sintoma "..." --fix "..." --casa app-layer/f1 --verificado "sim · <fonte>"

Formato da entrada gerada:

    ### [P0|P1|P2] <slug> — <título>
    - Onde: <arquivo:linha>
    - Sintoma: <resultado errado / hole>
    - Fix: <correção>
    - Casa: <#issue / milestone>
    - Verificado: <sim|não> · <fonte/data>

> `tools make flaw` substituiu o `cat >>` cru — logar falha via shell era, ele mesmo, um hole.

> **Auditoria 2026-07-23:** este arquivo é append-only e nunca marcava resolução —
> 13/17 entradas abaixo já estavam corrigidas no código (confirmado por leitura
> direta, não pelo protocolo de dedup). Reorganizado em **Abertos** (ainda reais)
> e **Resolvidos** (mantidos como histórico, não apagados). Auditar aqui antes de
> abrir issue nova: um item "resolvido" que reaparecer é regressão, não hole novo.

---
## Abertos

### [P1] board-drift-nunca-cura — cura de drift existe mas está órfã (nenhum comando chama)
- Onde: packages/cli/src/github/lib/reconcile.mjs:196-233 (`reconcileClosedPipelineIssues`, implementada) · zero call-sites fora de reconcile.mjs
- Sintoma: a função de cura (varre issues CLOSED com label `pipeline:*` órfã, limpa label + move board) foi escrita mas nenhum plugin/CLI a invoca — código morto, o drift ainda não se autocura na prática.
- Fix: expor via `github sync reconcile --closed` (ou flag equivalente) chamando `reconcileClosedPipelineIssues`.
- Casa: app-layer/f2 (novo)
- Verificado: sim · auditoria 2026-07-23 (leitura direta do código)

### [P1] sync-sem-retarget-base-pr — sem comando p/ retargetar base de PR (stacked) -> gh api cru
- Onde: packages/cli/src/github/sync/pr.mjs
- Sintoma: retargetar a base de um PR (empilhar/desempilhar) exige `gh api -X PATCH repos/O/R/pulls/N -f base=<ref>` cru; `gh pr edit --base` quebra em GraphQL 'Projects classic deprecado'. Sem equivalente prismanage.
- Fix: `github sync pr --base <ref>` (ou `github pr retarget <N>`) via REST PATCH.
- Casa: #21
- Verificado: sim · matheus 2026-07-20 (stacked PR #194) · reconfirmado 2026-07-23

### [P1] checksession-cwd-ignorado — pretool-guard.mjs: checkSession() ignora o cwd do payload, falso positivo em worktree isolada
- Onde: packages/cli/templates/claude/hooks/pretool-guard.mjs:112-120 (`checkSession(fast)` sem parâmetro `cwd`, `spawnSync` sem opção `cwd`) · :206 (call-site tem `cwd` em escopo desde a linha 177 e não repassa)
- Sintoma: git commit numa worktree isolada foi negado com 'working dir PRINCIPAL com risco de colisao', apesar de `git rev-parse --show-toplevel` confirmar toplevel distinto. `classifyCommand` (linha 200) já recebe `{ cwd }` corretamente — só `checkSession` ficou de fora.
- Fix: `checkSession(fast, cwd)` repassando `{ cwd }` pro `spawnSync`; editar o TEMPLATE (não o `.claude/` gerado) + `prismanage setup run claude --overwrite`.
- Casa: worktree doc-multi-round-design, sessao orquestrador fimdatrilha 2026-07-22
- Verificado: sim · auditoria 2026-07-23 (leitura direta do código, ambos template e gerado)

### [P2] no-close-issue-command — Sem comando prismanage para fechar issue (gh issue close cru)
- Onde: ausência de `github/sync/close.mjs` — `sync/journal` só comenta, não fecha
- Sintoma: fechar uma issue como redundante (achado por análise, sem PR/merge) exige `gh issue close` cru; nenhum comando prismanage cobre esse caminho.
- Fix: novo `github sync close <n> --reason <not-planned|completed> [--comment texto]` — comenta via journal e fecha via gh, expondo o caminho completo.
- Casa: app-layer/f2 (novo)
- Verificado: sim · matheus 2026-07-20 (fechamento do #63) · reconfirmado 2026-07-23

---
## Resolvidos

_Mantidos como histórico (append-only) — cada um confirmado corrigido por leitura direta do código em 2026-07-23. Se algum destes reaparecer, é regressão, não achado novo._

### [P0] sync-done-so-aceita-pr — `github sync done <N>` só aceita nº de PR, não de issue
- Onde: packages/cli/src/github/sync/done.mjs:126-137 (trata N como PR via `gh pr view`) · :175-181 (erro)
- Sintoma: passar o nº da issue → "PR não encontrado", mesmo o pipeline conhecendo o vínculo issue↔PR; o fix_hint (:179) nem cogita que N seja issue.
- Fix: resolver issue→PR (closingIssuesReferences / branch `issue-N`) e desambiguar; ou erro com dica "#N é issue; o PR é #M".
- Casa: app-layer/f1 (novo)
- Verificado: sim · verificador 2026-07-19

### [P0] sync-done-checks-indisponiveis — docs trava p/ sempre; rollup vazio mergeia sem gate
- Onde: done.mjs:58-60 (docs PENDING bloqueia) · :69-73 (pending genérico bloqueia) · :48,63,69 (rollup VAZIO passa) · :238 (merge sem --admin)
- Sintoma: sem classificar "infra-indisponível vs falhou": check preso em PENDING (Actions morto/billing) bloqueia eternamente; e o outro lado — rollup vazio passa e MERGEIA sem gate de CI (ver rollup-vazio-mergeia).
- Fix: classificar checks-indisponíveis-por-infra → degrade p/ merge manual/`--admin`; rollup vazio NÃO deve passar como ok.
- Casa: #180 + #498 · app-layer/f1
- Verificado: sim · verificador 2026-07-19

### [P0] reconcile-branch-fallback-ignora-refs — move board p/ Done por branch mesmo com `Refs #N`
- Onde: packages/cli/src/github/lib/reconcile.mjs:40-43 (fallback headRefName→`issue-N`) · :93-109 (move Done + clearPipelineState)
- Sintoma: sem closing-refs, o fallback por NOME DE BRANCH dispara mesmo quando o corpo diz `Refs #N` (não-Closes) → move board p/ Done + limpa `pipeline:*`. (NÃO chama `gh issue close` — efeito é board+label.) Fuzzy-título e cascata já corrigidos (SFF-010/011); este é o resíduo.
- Fix: fallback de branch só age quando o corpo tem keyword de fechamento; `Refs`/`Part of` nunca movem. Flag `--closes/--no-close`.
- Casa: #165 SFF-010/011 (fix incompleto) · ver reconcile-batch-amplifica
- Verificado: sim (PARCIAL) · verificador 2026-07-19

### [P1] sync-done-rollup-vazio-mergeia — merge sem NENHUM check quando rollup vazio
- Onde: done.mjs:48 (`statusCheckRollup ?? []`) → failed=[]/pending=[] → validatePR ok → merge
- Sintoma: PR onde o Actions nunca produziu check passa silencioso. Outro lado do sync-done-checks-indisponiveis.
- Fix: rollup vazio = "sem sinal", não "aprovado" — exigir `--admin` explícito.
- Casa: #180 · app-layer/f1
- Verificado: sim · verificador 2026-07-19

### [P1] reconcile-batch-amplifica — `sync reconcile --days N` move em massa por branch
- Onde: done.mjs:286 + reconcile.mjs:80 (ambos chamam `reconcileMergedPR`)
- Sintoma: `sync reconcile --days 30` move p/ Done TODA issue cuja branch casa `issue-N`, ignorando Closes vs Refs — em lote.
- Fix: mesmo do reconcile-branch-fallback (honrar keyword do corpo).
- Casa: #165 SFF-010/011
- Verificado: sim · verificador 2026-07-19

### [P1] make-issue-sem-dedup — `github make issue` cria duplicata sem avisar
- Onde: packages/cli/src/github/make/issue.mjs:202-212 (`gh issue create` direto, zero busca prévia)
- Sintoma: criou #766 idêntica a #765 aberta.
- Fix: pré-criação, buscar issue aberta com mesmo título/spec e avisar/abortar (`--force` p/ forçar).
- Casa: app-layer/f1 (novo)
- Verificado: sim · verificador 2026-07-19

### [P1] agent-start-naming — worktree nasce `agent/N`, `sync pr` quer `issue-N`
- Onde: packages/cli/src/agent/lib/worktree.mjs:97-99 (branch=`agent/`+nome) vs packages/cli/src/github/sync/pr.mjs:46-49 (`parseIssueNumberFromBranch` exige literal `issue-`)
- Sintoma: `agent sync start 42`→`agent/42` não casa `issue-(\d+)` → forçou rename via git cru. Nuance: `agent sync start issue-42`→`agent/issue-42` CASA; só o bare-número quebra.
- Fix (mais barato): `agent sync start` normaliza o nome p/ `issue-<N>` (sem tocar no regex).
- Casa: #165 SFF-032 · app-layer/f1
- Verificado: sim · verificador 2026-07-19

### [P1] detach-cego-a-crlf — `agent sync detach` trava por diff só-EOL
- Onde: packages/cli/src/agent/sync/detach.mjs:74 (`isDirty(root)`) → packages/cli/src/lib/git.mjs:122-134 (`git status --porcelain`, sem `--ignore-*`)
- Sintoma: sitemap.xml com diff só-CRLF (real vazio) trava o detach; sem `--force` no gate de sujeira.
- Fix: checagem de limpeza ignora EOL/whitespace (renormalize / `--ignore-all-space`) ou `--force`.
- Casa: app-layer/f1 (novo)
- Verificado: sim · verificador 2026-07-19

### [P1] board-drift-nunca-cura — drift sem PR recente fica preso
- Onde: packages/cli/src/github/check/context.mjs:638-644 (só REPORTA) · packages/cli/src/github/sync/reconcile.mjs:36,44 (escopo = janela de PRs merged `--days`)
- Sintoma: issue CLOSED por close manual / PR antigo nunca sai de In Progress no board (fora da janela do reconcile). Detecção existe (SFF-001), auto-cura não.
- Fix: caminho de cura fora da janela de PR (varrer issues CLOSED com label `pipeline:*` órfã).
- Casa: #165 SFF-001/012 (resíduo de escopo)
- Verificado: sim · verificador 2026-07-19

### [P1] github-start-draft-nao-worktree-first — modo draft ramifica no dir principal
- Onde: packages/cli/src/github/sync/start.mjs:213 (só o caminho numérico ramifica por mode) · :417 (draft faz `git checkout -b` no principal)
- Sintoma: modo draft sempre cria branch no dir principal, mesmo sob master-fixo/worktree-first.
- Fix: draft também provisiona worktree isolada (SFF-030/032).
- Casa: #165 SFF-030
- Verificado: sim · verificador 2026-07-19

### [P2] runner-fixhint-null — `makeErrorResponse` zera fix_hint
- Onde: packages/cli/src/_engine/runner.mjs:191 (`fix_hint: null` cravado)
- Sintoma: os 4 caminhos de `makeErrorResponse` (load/not-found/shape/throw) não propagam hint. Erros RETORNADOS por plugin preservam via `normalizeResults:155` — escopo limitado.
- Fix: threading do `fixHint` por `makeErrorResponse`.
- Casa: Config Error Layer (escopo oculto do #61)
- Verificado: sim · verificador 2026-07-19

### [P2] status-fixhint-errado — hint manda refazer auth; problema é config vazio
- Onde: packages/cli/src/github/check/status.mjs:40 (`REPO_OWNER` cru) · :42-48 (hint `gh auth refresh -s project`)
- Sintoma: config vazio → owner `''` → `gh project list --owner ''` falha → hint aponta scope de auth em vez de `.prismanage/config.json`. `check status` não chama `assertRepoConfigured`.
- Fix: classificar config-ausente (ConfigError) e emitir hint correto.
- Casa: #63 (Config Error Layer)
- Verificado: sim · verificador 2026-07-19

### [P2] assert-repo-configured-duplicado
- Onde: packages/cli/src/github/lib/config.mjs:67-70 (exportada) vs packages/cli/src/github/lib/milestones.mjs:34-37 (cópia idêntica)
- Sintoma: `milestones.mjs` importa `requireRepo/repoPath` de config mas redefine `assertRepoConfigured` localmente. Drift esperando acontecer.
- Fix: importar de config; lint anti-duplicação.
- Casa: app-layer/f1 (novo, higiene)
- Verificado: sim · verificador 2026-07-19

### [P1] check-issues-search-ausente — dup-check pré-criação exige gh cru
- Onde: packages/cli/src/github/make/issue.mjs:202-212 (sem guard de dup) · ausência de github/check/issues.mjs
- Sintoma: pra checar duplicata antes de criar não há read-command; forçou busca de issues via gh cru (dogfood do agente 4, criou #766 dup de #765)
- Fix: (a) guard de dedup em make issue; (b) novo github check issues com --search e --milestone
- Casa: app-layer/f1
- Verificado: sim · dogfood 2026-07-19

### [P2] check-milestones-oculta-descricao — sem ver a descrição do milestone via prismanage
- Onde: packages/cli/src/github/check/milestones.mjs (só título+%) · sem comando de detalhe por milestone
- Sintoma: pra conferir a descrição do milestone forçou chamada crua à API; listar issues por milestone também forçou gh cru
- Fix: check milestones --verbose / github check milestone <n> imprime a descrição; check issues --milestone <n> lista
- Casa: app-layer/f1
- Verificado: sim · dogfood 2026-07-19

### [P2] check-ears-assume-milestone-spec-driven — check ears reclama de milestone bug-driven
- Onde: packages/cli/src/github/check/ears.mjs
- Sintoma: check ears --milestone 21 reclama "não declara EARS"; a gate assume todo milestone spec/EARS-driven, mas app-layer/f1 é bug-driven
- Fix: check ears tolera milestone bug-driven (sem EARS) sem reportar como falha
- Casa: app-layer/f1
- Verificado: sim · dogfood 2026-07-19

### [P1] sync-sem-retarget-base-pr — sem comando p/ retargetar base de PR (stacked) -> gh api cru
- Onde: packages/cli/src/github/sync/pr.mjs
- Sintoma: retargetar a base de um PR (empilhar/desempilhar) exige gh api -X PATCH repos/O/R/pulls/N -f base=<ref> cru; gh pr edit --base quebra em GraphQL 'Projects classic deprecado'. Sem equivalente prismanage.
- Fix: github sync pr --base <ref> (ou github pr retarget <N>) via REST PATCH; ou o sync done do PR-base deletar o remoto p/ o GitHub re-apontar dependentes sozinho
- Casa: #21
- Verificado: sim · matheus 2026-07-20 (stacked PR #194)

### [P1] sync-done-delete-branch-worktree — sync done reporta delete-branch mas deixa branch remoto orfao em worktree (Windows)
- Onde: packages/cli/src/github/sync/done.mjs:238
- Sintoma: com head branch em worktree (Windows), gh pr merge --delete-branch falha no delete local ('used by worktree') e NAO deleta o remoto; sync done reporta 'merged (--merge, delete-branch)' mas o branch remoto sobra orfao — e PRs empilhados nele nao re-apontam a base sozinhos.
- Fix: detectar head em worktree e mergear SEM --delete-branch, deletando o remoto via API (gh api -X DELETE .../git/refs/heads/<branch>) + agent sync prune; nunca reportar delete-branch se nao ocorreu
- Casa: #21
- Verificado: sim · matheus 2026-07-20 (merge #192/#194)

### [P2] gates-cmdexe-quebra-node-e-aspas — gates.mjs quebra node -e com aspas duplas aninhadas no cmd.exe (Windows)
- Onde: packages/cli/src/github/lib/gates.mjs (spawnSync cmd.exe /d /s /c)
- Sintoma: gate declarado como node -e "import(...).then(...)" falha com 'Unterminated string constant' no Windows — cmd.exe /c fecha a string nas aspas duplas internas; rodando o MESMO comando literal via shell POSIX (git-bash) funciona normalmente. Reproduzido na issue #212 (gate 3/3), código da issue estava correto — falso-negativo do runner.
- Fix: gates.mjs escapar/citar corretamente para cmd.exe (ou rodar via node -e com arquivo temporário em vez de string inline, ou spawnar sem shell:true passando args como array)
- Casa: app-layer/f1
- Verificado: sim · matheus 2026-07-20 (issue #212, reproduzido independentemente)

### [P2] no-close-issue-command — Sem comando prismanage para fechar issue (gh issue close cru)
- Onde: ausência de github/sync/close.mjs — sync/journal só comenta, não fecha
- Sintoma: fechar #63 como redundante (achado por análise, sem PR/merge) exigiu gh issue close cru; nenhum comando prismanage cobre esse caminho
- Fix: novo github sync close <n> --reason <not-planned|completed> [--comment texto] — comenta via journal e fecha via gh, expondo o caminho completo
- Casa: app-layer/f1
- Verificado: sim · matheus 2026-07-20 (fechamento do #63)

### [P1] checksession-cwd-ignorado — pretool-guard.mjs: checkSession() ignora o cwd do payload, falso positivo em worktree isolada
- Onde: .claude/hooks/pretool-guard.mjs:114
- Sintoma: git commit numa worktree isolada (worktrees/<nome>, branch agent/<nome>) foi negado com 'working dir PRINCIPAL com risco de colisao', apesar de git rev-parse --show-toplevel confirmar toplevel distinto e 'prismanage agent check session' rodado manualmente na worktree confirmar sem risco
- Fix: checkSession() chama spawnSync('prismanage agent check session --json --fast', {shell:true,...}) SEM passar {cwd}. O processo do hook herda seu proprio process.cwd() (provavelmente o dir principal de onde a sessao Claude Code foi lancada), entao a checagem roda no dir ERRADO mesmo quando input.cwd (linha 177) aponta pra worktree isolada do comando Bash real. Corrigir: passar cwd (o mesmo resolvido na linha 177) como opcao de spawnSync em checkSession(), e propagar esse cwd para o commando prismanage
- Casa: worktree doc-multi-round-design, sessao orquestrador fimdatrilha 2026-07-22
- Verificado: não

# Falhas do senescal — inventário (append-only)

> Alvo determinístico das análises de fim-de-issue. Cada entrada = um comando que um
> agente precisou rodar como **git/gh CRU** (buraco na application layer) ou um comando
> senescal que deu **resultado errado**. Métrica: se o lock hook bloqueia git/gh cru e
> não existe equivalente senescal, é hole comprovado.

## Origem — 3 categorias (campo `--origem`, opcional em entradas antigas)

1. **`cru-direto`** — o agente rodou git/gh cru ele mesmo via Bash. O hook
   `pretool-senescal-lock.mjs` OBSERVA isso e grava em `.senescal/git-gh-cru.log` —
   tem rastro determinístico, é o caso "fácil".
2. **`handoff-humano`** — o agente pediu para o HUMANO rodar via `! <comando>` (ou colar
   manualmente) em vez de rodar ele mesmo. **Este é o caso perigoso**: passa por FORA do
   Bash tool, nenhum hook o vê, não entra no `git-gh-cru.log` — só existe registro se o
   próprio agente chamar `make flaw` NA HORA. Acontece o tempo todo com `gh` (comentar PR,
   ver logs de Actions, etc.) e a IA tende a tratar isso como workaround normal em vez de
   reconhecer que é exatamente o mesmo tipo de buraco do cru-direto, só que invisível.
   **Regra:** sempre que sugerir `!` para git/gh ao usuário, registre a falha no mesmo
   turno — não adie para o fim da issue (não tem log pra reler depois).
3. **`resultado-errado`** — um comando `senescal` existente devolveu resultado incorreto
   (não é ausência de comando, é bug no wrapper).

## Protocolo de análise — rodar no FIM da issue, ANTES do /clear

> Dono deste protocolo: papel `analista` (persona Nina Duarte, `agent-analista/f1`) — o
> orquestrador PODE invocá-lo pós-merge de forma opcional/não-bloqueante. Qualquer subagente
> também pode seguir este protocolo manualmente, como já era o caso.

Subagente executa (idempotente):
1. **Fonte:** lê `.senescal/git-gh-cru.log` (git/gh cru que o lock hook observou nesta
   sessão → candidatos a `cru-direto`). _Até o log existir: revise a própria sessão._
   Cada linha sem equivalente senescal = 1 hole.
2. Soma comandos senescal que erraram / deram resultado errado / exigiram workaround
   (`resultado-errado`).
3. Revisa a PRÓPRIA conversa em busca de sugestões `! <comando>` que a IA tenha feito ao
   usuário (`handoff-humano`) — isso NÃO aparece no log, só existe se já foi registrado na
   hora; este passo é uma rede de segurança para o que escapou do registro imediato.
4. **Dedup por `<slug>`** contra as entradas abaixo — já existe → pula.
5. Cada achado NOVO → roda o comando de append.
6. Nada novo → não faz nada.

## Comando de append (o que o subagente roda)
Use o plugin — dedup por slug embutido (PR #193):

    senescal tools make flaw --sev P1 --slug <slug> --titulo "..." \
      --origem cru-direto|handoff-humano|resultado-errado \
      --onde "arquivo:linha" --sintoma "..." --fix "..." --casa app-layer/f1 --verificado "sim · <fonte>"

Formato da entrada gerada:

    ### [P0|P1|P2] <slug> — <título>
    - Origem: <cru-direto|handoff-humano|resultado-errado>   (opcional — ausente em entradas pré-existentes)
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
>
> **Correção 2026-07-23 (mesmo dia, rodada 2):** a rodada anterior desta auditoria
> rodou contra um checkout desatualizado do dir principal (branch `fix/issue-240`
> detached, 2 commits atrás de `origin/master`) — 3 das 4 entradas abaixo listadas
> como "Abertos" já estavam corrigidas no `master` real. É o segundo incidente
> conhecido desse padrão (checkout velho esconde feature já mergeada). Confirme
> sempre contra `origin/master`, nunca contra o checkout local sem `git fetch`
> antes de auditar.

---
## Abertos

### [P1] gates-shell-sem-authz-issue-body — check gates roda shell:true sobre bloco da issue sem checar autoria (denylist, nao allowlist)
- Onde: packages/cli/src/github/check/gates.mjs:24,26-42
- Sintoma: qualquer linha do bloco ```gates do corpo da issue e executada via spawnSync shell:true, barrada so por denylist que nao cobre curl/node -e/powershell/redirecionamento/env exfil; nenhum check de authorAssociation da issue; workflow implement-milestone-issues.mjs roda isso automatico, em serie, sem checkpoint humano
- Fix: exigir authorAssociation (OWNER|MEMBER|COLLABORATOR) via gh issue view --json author,authorAssociation antes de aceitar o bloco gates, ou trocar denylist por allowlist de comandos conhecidos com args fixos
- Casa: app-layer/f2
- Verificado: sim · explorer 2026-07-25, confirmado por leitura direta

### [P1] sessions-registry-race-persona-collision — register() de sessions.json e read-modify-write sem lock, pode atribuir a mesma persona a 2 sessoes
- Onde: packages/cli/src/agent/lib/session-registry.mjs:139-160,185-224
- Sintoma: 2 sessoes chamando register() quase simultaneamente leem o mesmo snapshot, calculam a MESMA persona livre via round-robin, e cada uma escreve seu proprio registro; a 2a escrita vence no arquivo mas ambas ja receberam em memoria a mesma persona -- quebra a garantia de identidade unica (TG-16)
- Fix: lock de arquivo (.sessions.json.lock via wx/O_EXCL com retry/backoff) envolvendo read-decide-write, ou CAS por mtime/hash antes de sobrescrever
- Casa: app-layer/f2
- Verificado: sim · explorer 2026-07-25, confirmado por leitura direta

### [P2] flaw-append-race-duplica-falha — tools make flaw tem TOCTOU entre dedup-check e append em falhas.md
- Onde: packages/cli/src/tools/make/flaw.mjs:180-181,210
- Sintoma: le falhas.md e roda hasFlawSlug, so depois grava com appendFileSync, sem lock nem reler antes do append; 2 invocacoes concorrentes do mesmo slug (cenario real: o proprio protocolo fim-de-issue rodando em worktrees paralelas) podem ambas passar no dedup-check antes de qualquer uma escrever, duplicando a entrada
- Fix: mesmo lock de arquivo sugerido pra sessions-registry-race, ou reconfirmar hasFlawSlug imediatamente antes do appendFileSync dentro de uma secao protegida
- Casa: app-layer/f2
- Verificado: sim · explorer 2026-07-25, confirmado por leitura direta

### [P2] agent-registry-race-perde-metadata — registrySet/registryDelete de .registry.json tambem e read-modify-write sem lock, sem tmp+rename
- Onde: packages/cli/src/agent/lib/worktree.mjs:135-156
- Sintoma: 2 agent sync start concorrentes podem ambos ler o mesmo registry.json; o writeRegistry que terminar por ultimo sobrescreve o outro -- a worktree perdedora existe de verdade (git real) mas fica sem task/base/createdAt no registry, o que faz calculos de ahead/behind/merged caírem no fallback errado de base
- Fix: mesmo lock sugerido acima, + trocar writeFileSync direto por escrita atomica tmp+rename (padrao ja existe em session-registry.mjs:149-160, extrair pra helper comum)
- Casa: app-layer/f2
- Verificado: sim · explorer 2026-07-25, confirmado por leitura direta

### [P2] perf-status-flaky-threshold — perf.test.mjs: threshold de 8000ms para 'status' é flaky em máquina sob carga
- Onde: packages/cli/test/perf.test.mjs:52
- Sintoma: senescal status ocasionalmente excede 8000ms (visto 8159ms), não relacionado à mudança de fixHint da issue #251
- Fix: aumentar threshold ou usar média de N execuções
- Casa: 251
- Verificado: sim · 2026-12-15 · `packages/cli/test/perf.test.mjs:25` threshold 12000 + warm-up; 3/3 verde na auditoria

### [P2] flaw-tool-no-abertos-section — tools make flaw sempre appenda no fim do arquivo, sem nocao de secao Abertos vs Resolvidos
- Onde: packages/cli/src/tools/make/flaw.mjs:210
- Sintoma: entradas com Verificado: nao (achado aberto, sem fix) caem fisicamente dentro da secao ## Resolvidos por estar no fim do arquivo -- contradiz a semantica documentada da secao
- Fix: flaw.mjs deveria inserir antes do header ## Resolvidos quando --verificado comeca com nao, ou pelo menos avisar/perguntar a secao-alvo
- Casa: 251
- Verificado: sim · 2026-12-15 · `packages/cli/src/tools/make/flaw.mjs:221` `insertFlawBlock` insere antes de `## Resolvidos` (#495); lote tools 84/84

---
## Resolvidos

### [P2] no-close-issue-command — Sem comando senescal para fechar issue (gh issue close cru)
- Onde: `packages/cli/src/github/sync/close.mjs` (novo)
- Sintoma: fechar uma issue como redundante (achado por análise, sem PR/merge) exigia `gh issue close` cru; nenhum comando senescal cobria esse caminho.
- Fix: `github sync close <n> --reason <not-planned|completed> [--comment texto]` — comenta via journal e fecha via gh, expondo o caminho completo.
- Casa: #245 · app-layer/f2
- Verificado: sim · matheus 2026-07-20 (fechamento do #63) · resolvido 2026-07-23 (PR #246)

_Mantidos como histórico (append-only) — cada um confirmado corrigido por leitura direta do código em 2026-07-23. Se algum destes reaparecer, é regressão, não achado novo._

### [P1] board-drift-nunca-cura — cura de drift existe mas está órfã (nenhum comando chama)
- Onde: packages/cli/src/github/lib/reconcile.mjs (`reconcileClosedPipelineIssues`) · call-site em `packages/cli/src/github/sync/reconcile.mjs:19,41-47` (flag `--closed-issues`)
- Sintoma: a rodada 1 desta auditoria (2026-07-23) leu o dir principal num checkout desatualizado e concluiu "zero call-sites" — falso. O commit `1af0474 feat(github): sync reconcile --closed-issues cura board drift fora da janela` (2026-07-20) já expõe a função via `github sync reconcile --closed-issues`, três dias antes da auditoria rodar.
- Fix: já implementado — nada a fazer.
- Casa: n/a (não vira issue nova)
- Verificado: sim · rodada 2 2026-07-23 — `node packages/cli/bin/senescal.mjs github sync reconcile --closed-issues --dry-run` roda limpo (0 órfãs de 104 closed)

### [P1] sync-sem-retarget-base-pr — sem comando p/ retargetar base de PR (stacked) -> gh api cru
- Onde: packages/cli/src/github/sync/retarget.mjs (existe)
- Sintoma: mesmo padrão do item acima — o comando `github sync retarget` já existe (commit `9f21bd4 fix(github): retarget de base via REST + delete-branch honesto em worktree`, 2026-07-20); a rodada 1 não o encontrou por checar um checkout velho.
- Fix: já implementado — nada a fazer.
- Casa: n/a (não vira issue nova)
- Verificado: sim · rodada 2 2026-07-23 — `github sync retarget --help` resolve e descreve REST PATCH

### [P1] checksession-cwd-ignorado — pretool-guard.mjs: checkSession() ignora o cwd do payload, falso positivo em worktree isolada
- Onde: `packages/cli/templates/claude/hooks/pretool-guard.mjs:112,206` (fonte) · `.claude/hooks/pretool-guard.mjs` (gerado, por-clone)
- Sintoma: `checkSession()` não repassava `cwd` pro `spawnSync`, então a checagem sempre rodava contra o cwd do processo do hook em vez do cwd real do comando — falso positivo de colisão em worktree isolada.
- Fix: template corrigido e mergeado via issue #240 / PR #242 (`checkSession(fast, cwd)` repassando `{ cwd }`). O `.claude/hooks/` gerado LOCALMENTE neste repo ainda estava com a versão antiga até `senescal setup run claude --overwrite` rodar (2026-07-23) — não é regressão de código, é sincronização pendente de artefato gitignorado.
- Casa: #240 (fechada, PR #242 merged)
- Verificado: sim · rodada 2 2026-07-23 — `grep checkSession .claude/hooks/pretool-guard.mjs` confirma `(fast, cwd)` após overwrite

### [P2] no-close-issue-command — Sem comando senescal para fechar issue (gh issue close cru)
- **Correção 2026-07-23:** esta entrada estava indevidamente arquivada em Resolvidos com "Verificado: sim" — o comando NUNCA foi implementado (só existe `milestone-close.mjs`, não há `close.mjs` de issue). Entrada movida de volta pra **Abertos** (topo deste arquivo); mantida aqui riscada só como histórico do erro de arquivamento, não repita a duplicata.
- Casa: ver entrada ativa em Abertos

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
- Verificado: sim · 4/4 call-sites confirmados 2026-07-25 (issue #251) — os 2 restantes (plugin inválido, exceção não mapeada) agora passam `fixHint`; testes em `packages/cli/__tests__/runner.test.mjs`

### [P2] status-fixhint-errado — hint manda refazer auth; problema é config vazio
- Onde: packages/cli/src/github/check/status.mjs:40 (`REPO_OWNER` cru) · :42-48 (hint `gh auth refresh -s project`)
- Sintoma: config vazio → owner `''` → `gh project list --owner ''` falha → hint aponta scope de auth em vez de `.senescal/config.json`. `check status` não chama `assertRepoConfigured`.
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

### [P2] check-milestones-oculta-descricao — sem ver a descrição do milestone via senescal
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
- Sintoma: retargetar a base de um PR (empilhar/desempilhar) exige gh api -X PATCH repos/O/R/pulls/N -f base=<ref> cru; gh pr edit --base quebra em GraphQL 'Projects classic deprecado'. Sem equivalente senescal.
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

### [P2] no-close-issue-command (arquivamento incorreto — ver correção acima)
- Este era o registro original (2026-07-20, fechamento do #63); ficou arquivado aqui como "Verificado: sim" por engano — o comando nunca foi implementado. Corrigido em 2026-07-23: entrada ativa única agora em **Abertos**, no topo do arquivo.

### [P1] checksession-cwd-ignorado — pretool-guard.mjs: checkSession() ignora o cwd do payload, falso positivo em worktree isolada
- Onde: .claude/hooks/pretool-guard.mjs:114 (achado original, 2026-07-22)
- Sintoma: git commit numa worktree isolada (worktrees/<nome>, branch agent/<nome>) foi negado com 'working dir PRINCIPAL com risco de colisao', apesar de git rev-parse --show-toplevel confirmar toplevel distinto e 'senescal agent check session' rodado manualmente na worktree confirmar sem risco
- Fix: checkSession(fast, cwd) repassando {cwd} pro spawnSync — ver entrada completa acima (topo de Resolvidos) com commits e verificação de 2026-07-23
- Casa: #240 (fechada, PR #242 merged)
- Verificado: sim · confirmado 2026-07-23 (duplicata da entrada acima, consolidada aqui)

### [P2] milestone-from-spec-path-traversal — milestone-from-spec ignora resolveFeatureDir e faz join cru com argumento da CLI
- Onde: packages/cli/src/github/make/milestone-from-spec.mjs:128
- Sintoma: feature vem de args.positional[0] sem validacao e vai direto pro join(); um valor com ../ escapa de docs/especificacoes/ e le tasks.md/ears.md/prd.md de qualquer lugar do disco; com --create/--update publica esse conteudo num milestone GitHub publico
- Fix: trocar o join cru por resolveFeatureDir(ctx, { featureName: feature }) (packages/cli/src/lib/specs.mjs:99), mesmo padrao ja usado em sync/pr.mjs, sync/spec-pr.mjs e make/issues-from-spec.mjs
- Casa: app-layer/f2
- Verificado: sim · resolvido pela issue atual (PR desta issue), 2026-07-25

### [P2] gh-pr-edit-projects-classic — gh pr edit --body-file falha com erro de Projects (classic) deprecado
- Onde: gh pr edit (CLI externo)
- Sintoma: gh pr edit --body-file retorna exit 1 com 'GraphQL: Projects (classic) is being deprecated ... (repository.pullRequest.projectCards)' e NAO aplica a mudanca (body fica intocado), mesmo em PR sem nenhum Project classic vinculado
- Fix: usar REST direto: gh api repos/OWNER/REPO/pulls/N -X PATCH -f body="..." em vez de gh pr edit --body-file
- Casa: #265
- Verificado: sim · 2026-12-15 · zero `gh pr edit` em `src/` (só comentários); retarget via REST (`sync/retarget.mjs`)

### [P2] eslint-no-unused-vars-pre-existentes — 3 erros de eslint no-unused-vars pré-existentes em packages/cli (master)
- Onde: packages/cli/src/github/lib/playbook.mjs:11; packages/cli/test/hooks-command-verbs.test.mjs:318; packages/cli/test/session-registry.test.mjs:23
- Sintoma: pnpm exec eslint . falha com 3 erros no-unused-vars (ghCliAsync, start, JsonFileSessionRegistry) já presentes em origin/master, fora do escopo do PR #268
- Fix: remover os imports/vars não usados ou prefixar com _ conforme a regra do projeto
- Casa: 267
- Verificado: sim · re-confirmado aberto em 2026-07-31 · auditoria Nina (worktree ide, origin/master 5186845) · NOTA: dos 3 originais, 2 foram resolvidos (start em hooks-command-verbs agora é destructuring usado; JsonFileSessionRegistry idem) — resta só `ghCliAsync` em playbook.mjs:11 como import-fantasma

### [P0] senescal-root-vaza-entre-worktrees — SENESCAL_ROOT herdado faz comando resolver a raiz ERRADA quando rodado de dentro de uma worktree
- Onde: packages/cli/src/_engine/root.mjs:96 (envRoot = process.env.SENESCAL_ROOT, prioridade 1 na resolucao de paths.root)
- Sintoma: um subagente pr-reviewer rodando `senescal tools make flaw` de dentro de worktrees/defesa-master-fixo escreveu a entrada em .senescal/falhas.md do DIR PRINCIPAL (nao da worktree), deixando o dir principal sujo sem nenhum comando "de escrita" ter sido rodado la — mesma classe de vazamento que a review c1 do PR #265 ja tinha achado (agent sync merge propagando SENESCAL_ROOT=MAIN pro processo de git() em _integration). paths.root = join(paths.root, '.senescal', 'falhas.md') em tools/make/flaw.mjs:178 e correto (usa paths.root, nao mainWorktreePath) — o bug e paths.root em si resolver errado quando SENESCAL_ROOT esta setado no ambiente (variavel de usuario/OS, nao por-processo) enquanto cwd esta numa worktree secundaria.
- Fix: root.mjs deveria preferir a deteccao por cwd (git rev-parse --show-toplevel / git worktree list) sobre SENESCAL_ROOT quando cwd claramente esta dentro de uma worktree secundaria registrada — ou todo spawn interno (sh/git/ghCli) deveria dar scrub de SENESCAL_ROOT por padrao, nao so o hook post-merge (fix pontual do PR #265). Precisa de investigacao de escopo antes de mexer — root.mjs e fundacional.
- Casa: #267
- Verificado: sim · re-confirmado aberto em 2026-07-31 · auditoria Nina (worktree ide, origin/master 5186845) · root.mjs:96-100 AINDA prioriza env sobre cwd; promoção P1→P0 decidida pelo coordenador (risco de colisão entre agentes)

### [P2] changelog-crlf-lf-mix-diff-noise — CHANGELOG.md mistura CRLF/LF no blob historico — qualquer edicao gera diff de arquivo inteiro
- Onde: packages/cli/CHANGELOG.md:1-483
- Sintoma: git diff/git status marca o arquivo inteiro como modificado mesmo restaurando bytes identicos ao HEAD anterior (confirmado via git show HEAD~1:arquivo > arquivo + git status ainda mostra M); causa: blob commitado historicamente com CRLF embutido (434 linhas) misturado com LF (49 linhas), e core.autocrlf=true (gitconfig global do Git for Windows) normaliza so o lado working-tree na comparacao, nunca o blob armazenado
- Fix: normalizar o arquivo inteiro para um unico EOL (LF, batendo com o autocrlf=true) em um commit dedicado de 'chore(cli): normaliza EOL do CHANGELOG.md', separado de qualquer mudanca de conteudo, para nao poluir PRs futuros — alternativa: .gitattributes com `*.md text eol=lf` força normalização no checkout
- Casa: 277
- Verificado: sim · re-confirmado aberto em 2026-07-31 · auditoria Nina (worktree ide, origin/master 5186845) · CHANGELOG.md ainda "with CRLF line terminators", 492 linhas CRLF no blob

### [P1] plugin-ide-editor-sem-default-export — Plugin agent/sync/ide-editor sem default export objeto
- Origem: cru-direto
- Onde: packages/cli/test/senescal.test.mjs:33
- Sintoma: Teste de contrato de plugins falha: 'agent/sync/ide-editor: sem default export objeto' — pré-existente na master, fora do escopo da issue #321
- Fix: Corrigir o plugin agent/sync/ide-editor para exportar default object com run(), description, action e severity
- Casa: 321
- Verificado: sim · 2026-12-15 · OBSOLETO: `agent/lib/ide-editor.mjs` é lib nomeada (fora do discover); plugin real `agent/sync/ide.mjs` tem default export (probe `discoverPlugin` ok)

### [P2] handoff-force-push-342 — Force-push cru via ! após rebase da PR #342
- Origem: handoff-humano
- Onde: PR #342 (chore/artefacts-coordination)
- Sintoma: Após rebase resolver conflito em .senescal/falhas.md, sync push recusou (non-fast-forward). Hook bloqueia force-push cru e sync push não tem flag --force. Sugerido ! git push --force-with-lease ao humano.
- Fix: Duas melhorias: (1) sync push detectar rebase e oferecer --force-with-lease; (2) hook permitir force-push quando a branch é do próprio agente (self-branch) e há confirmação explícita
- Casa: workflows-deterministicos-v2
- Verificado: sim · episódio PR #342, commit 74de898

### [P2] win32-detector-cwd-invisivel — Detector de sessao por wmic/ps nao ve cwd de processo — falso-negativo empirico no Windows
- Origem: resultado-errado
- Onde: packages/cli/src/agent/lib/process-detect.mjs:45
- Sintoma: wmic get CommandLine,ExecutablePath NAO expoe o cwd do processo. Demonstrado na maquina: 10 processos claude/node vivos, 0 com o path do repo no argv — isSessionAlive retorna false para dir com sessao viva. Consequuencia: sessao viva com branch mergeada vira falso claude-session-stale (teto de dano: warn-only, git recusa remover arvore suja). Unix tem o mesmo buraco (ps args nao expoe cwd).
- Fix: Direcao futura: heartbeat/lockfile da sessao na propria worktree (registro ativo) ou scan de processos-filho; o scan de argv atual so cobre a direcao falso-positivo com confiabilidade
- Casa: #398
- Verificado: sim · 2026-12-15 · #551 Caminho A: matching puro `stateEntriesIndicateAlive` + leitura tolerante do agents-state como fonte adicional em `isSessionAlive` (packages/cli/src/agent/lib/process-detect.mjs), varredura argv/proc intocada; `node --test test/process-detect.test.mjs test/agent-worktrees-reconcile.test.mjs test/agent-sessions.test.mjs` = 72 pass / 0 fail

### [P1] migracao-hooks-modulares-perde-cobertura-heredoc-ghapi — Migracao modular de hooks (9731fff/PR #408) nao portou heredocSpans + apiEquivalent + helpers puros do session-rehydrate
- Origem: resultado-errado
- Onde: packages/cli/templates/claude/hooks/rules/senescal-lock.mjs:65
- Sintoma: O decide() da rule senescal-lock bloqueia APENAS os 5 verbos diretos (gh pr create/merge, gh issue create, git push, git worktree add): gh api equivalente a publicar (POST /pulls, PUT /pulls/N/merge, POST /issues, graphql mutation) passa livre, e o tokenizador (lib/command-verbs.mjs) perdeu heredocSpans/mascaramento de corpo de heredoc — um heredoc com a palavra senescal no corpo mascara a decisao. Adicionalmente rules/session-rehydrate.mjs tornou privados os helpers puros (extractName/scanResources) e o announce perdeu o description dos recursos (#121). Descoberto ao realinhar a suite de testes na #451.
- Fix: Decidir (planner): portar apiEquivalent + heredocSpans para a arquitetura modular (rules/senescal-lock.mjs + lib/command-verbs.mjs) restaurando o hardening dos commits 3ad41e1/77553ad/3a0d3e2, OU aceitar a reducao e documenta-la no HOOKS-CHEATSHEET; para session-rehydrate, re-exportar os helpers puros (ou remover a pretensao de teste unitario deles)
- Casa: 451
- Verificado: sim · 2026-12-15 · `stripHeredocBodies` no senescal-lock (#493) + bloqueio de escrita `gh api`

### [P2] setup-check-cli-marker-session-guard-obsoleto — setup check cli usa session-guard.mjs como marker de provisionamento — arquivo nao e mais criado pela arquitetura modular
- Origem: resultado-errado
- Onde: packages/cli/src/setup/check/cli.mjs:38
- Sintoma: Apos a migracao modular dos hooks (9731fff/PR #408), setup run claude provisiona entry-points/run.mjs + rules/ e NUNCA MAIS cria session-guard.mjs; o check usa esse arquivo como marker entao em projetos recem-provisionados ele retorna ok:true com 'nao provisionou os hooks (nada a checar)' mesmo com hooks instalados — e o diagnostico de senescal fora do PATH silencia. Drift relacionado: textos citando os hooks antigos em src/setup/run/claude.mjs:175-177 e src/setup/check/cli.mjs:58.
- Fix: Trocar o marker para um arquivo que o provisionamento atual cria (ex.: .claude/hooks/entry-points/run.mjs ou .claude/hooks/config.json) e atualizar os textos que citam os monolitos removidos
- Casa: 451
- Verificado: sim · 2026-12-15 · marker entry-points/run.mjs + caso legado-no-op em setup-check-cli.test.mjs

### [P1] migracao-hooks-regride-checksession-cwd — Migracao modular de hooks regride o fix checksession-cwd-ignorado: session-state.mjs nao passa cwd ao spawn do check session
- Origem: resultado-errado
- Onde: packages/cli/templates/claude/hooks/conditions/session-state.mjs:24
- Sintoma: O pretool-guard antigo (removido em 9731fff) passava o cwd do payload ao spawnSync de senescal agent check session (fix da flaw checksession-cwd-ignorado, RESOLVIDA); a condicao modular session-state.mjs nao recebe/usa cwd e o runner instalado nem passa ctx.cwd as rules. Resultado: sessao iniciada no dir principal que trabalha numa worktree isolada via cd recebe deny de protected-branch/dirty-tree em TODO git commit — o check session avalia o dir principal (master nao-detached) em vez da worktree. Workaround atual: git -C <worktree> (regra do alvo), que os gates pulam por ser outra arvore.
- Fix: checkSession(fast, cwd) recebendo o cwd do payload (input.cwd || process.cwd(), ja montado no ctx do runner novo) e passando na opcao cwd do spawnSync; atualizar installed hooks via setup run claude
- Casa: 451
- Verificado: sim · 2026-12-15 · `checkSessionFast(cwd)` em `conditions/session-state.mjs` + `ctx.cwd` no runner

### [P2] teste-contrato-rejeita-action-phase — Teste de contrato rejeita action phase dos plugins agent/phase
- Origem: resultado-errado
- Onde: packages/cli/test/senescal.test.mjs:30
- Sintoma: Apos #442 a suite tem 8 fails: contrato diz agent/phase/commit action invalida phase; discoverAll tambem falha
- Fix: Incluir phase nas actions validas do teste de contrato ou alinhar o contrato dos plugins de fase
- Casa: #445
- Verificado: sim · 2026-12-15 · `VALID_ACTIONS` inclui `phase` no teste de contrato; plugins `agent/phase/*` sem `load_error`

### [P2] testes-pre-existentes-falham-master-pos442 — session-rehydrate e setup-run-claude falham na master sem causa em hooks
- Origem: resultado-errado
- Onde: packages/cli/test/session-rehydrate.test.mjs:1
- Sintoma: Ambos falham na master verificado no dir principal sem o diff da #445; causa raiz nao diagnosticada
- Fix: Diagnosticar cada arquivo isolado e comparar com estado anterior ao PR #442
- Casa: #445
- Verificado: sim · 2026-12-15 · `session-rehydrate` + `setup-run-claude` 19/19 verdes na auditoria

### [P2] make-flaw-flag-fix-booleana — tools make flaw: --fix separado do valor e engolido pelo parser
- Origem: resultado-errado
- Onde: packages/cli/src/lib/args.mjs
- Sintoma: make flaw --fix f reporta Campos obrigatorios ausentes: fix; o parser trata --fix como flag booleana; --fix=f funciona; o --help documenta a forma quebrada
- Fix: Tirar fix da lista de flags booleanas do parseArgs ou tratar valor seguinte quando nao-booleana
- Casa: #445
- Verificado: sim · 2026-09-11 · duplicata de args-fix-boolean-colide-make-flaw (mesmo root cause, fix único); removido 'fix' de BOOLEAN_FLAGS em args.mjs; regressão coberta por packages/cli/test/args.test.mjs (`--fix "valor com espaço"` agora captura o valor); node --test confirma 1653/1653 verdes

### [P2] cheatsheet-hooks-sem-master-write-guard — HOOKS-CHEATSHEET.md (staged, nao-mergeado) sem a linha do master-write-guard
- Origem: cru-direto
- Onde: .claude/hooks/HOOKS-CHEATSHEET.md:57
- Sintoma: A rule master-write-guard (#447) nao aparece na tabela 'Mapeamento de hooks' nem nas tabelas de comandos bloqueados do cheatsheet (que ainda nem esta no origin/master - trabalho staged de outra sessao no dir principal). Quando o cheatsheet for mergeado, agentes nao verao o novo gate documentado.
- Fix: Ao mergeado o HOOKS-CHEATSHEET.md, adicionar linha '| master-write-guard | Write/Edit/NotebookEdit no dir principal em master/detached | NAO - so ferramentas de escrita' na tabela Mapeamento de hooks + exemplo no bloco ERRADO/CERTO
- Casa: #447
- Verificado: sim · 2026-12-15 · linha presente em `templates/claude/hooks/HOOKS-CHEATSHEET.md:65` (e no live)

### [P1] paridade-live-template-config-json-divergente — config.json live x template divergem no origin (message fields x issue-state-check)
- Origem: cru-direto
- Onde: .claude/hooks/config.json vs packages/cli/templates/claude/hooks/config.json
- Sintoma: No origin/master 0d39b33 os dois config.json diferem: live tem campo message em 9 rules e NAO tem issue-state-check; template nao tem message (exceto senescal-lock) e TEM issue-state-check (prio 160). Introduzido por f0df850 (tocou so o live). rules/persona-guard.mjs e session-identity.mjs tambem divergem (#446 tocou so o live - flaw template-hooks-desatualizado-pos446). Consequencia: setup run claude --overwrite sobrescreve o live com o template, perdendo os 9 message fields.
- Fix: Issue propria de re-sync live x template: template como fonte de verdade, reconciliar config.json + persona-guard.mjs + session-identity.mjs; depois gate de paridade no setup
- Casa: #447
- Verificado: sim · 2026-12-15 · `hooks-config-parity` trava deep-equal; live x template byte-idênticos na auditoria

### [P2] sync-deps-falha-target-fechada — sync deps reporta FALHA quando alvo do blocked_by esta MERGED/CLOSED (dep ja satisfeita deveria ser pulada)
- Origem: resultado-errado
- Onde: packages/cli/src/github/sync/deps.mjs:206
- Sintoma: sync deps milestone 23 produziu 3 FALHAS (gh api POST blocked_by exit 1) para alvos MERGED (#366, #338, #265); o unico alvo OPEN (#375) passou. A API do GitHub rejeita blocked_by com issue fechada. getIssueState ja retorna o estado mas so e usado para o id.
- Fix: Antes de addNativeBlockedBy, pular alvos CLOSED/MERGED com linha info dep-ja-satisfeita em vez de tentar o POST e reportar FALHA
- Casa: #398
- Verificado: sim · 2026-12-15 · `classifyDepActions` skip-closed (#505) em `sync/deps.mjs`

### [P2] args-fix-boolean-colide-make-flaw — Flag 'fix' sempre-boolean em args.mjs colide com --fix <valor> do tools make flaw
- Origem: resultado-errado
- Onde: packages/cli/src/lib/args.mjs:32
- Sintoma: tools make flaw --fix 'texto' reporta 'Campos obrigatorios ausentes: fix' porque args.mjs declara fix como sempre-booleana: o valor vira posicional e flags.fix=true (flagStr(true)=''). O proprio usage do make flaw documenta --fix <valor> com espaco. Workaround nao-obvio: --fix=valor.
- Fix: Remover 'fix' da lista ALWAYS_BOOLEAN ou fazer make flaw aceitar o valor via posicional/flag alt (--correcao); documentar a forma =valor no usage
- Casa: #398
- Verificado: sim · 2026-09-11 · entrada canônica — mesma correção de make-flaw-flag-fix-booleana (dup); 'fix' removido de BOOLEAN_FLAGS (args.mjs), mantendo --fix=valor e --fix seguido de outra flag como boolean; teste novo packages/cli/test/args.test.mjs

### [surface] agents-state-json-acumula-entradas-stale — agents-state.json acumula entradas de worktrees extintas sem comando de reconciliacao
- Origem: resultado-errado
- Onde: .senescal/agents-state.json:1
- Sintoma: agents-state.json tem ~60 entradas de sessoes antigas (issue-156 a issue-371, worktrees .claude antigas) apontando para diretorios que nao existem mais. agent sync prune remove diretorios orfaos e 0 entradas fantasma, mas nao reconcilia este arquivo. check list ignora essas entradas (mostrou so 3 agentes), entao o lixo e invisivel mas cresce indefinidamente.
- Fix: Adicionar reconciliacao do agents-state.json no prune (drop de entradas cujo worktree_path nao existe) ou comando agent sync reconcile
- Casa: #398
- Verificado: sim · 2026-12-15 · TTL 24h com poda em `agent/lib/state.mjs` (#509); `agent-state-store` 21/21

### [P2] prune-findnestedworktrees-import-fantasma — prune.mjs importa findNestedWorktrees sem usar (eslint no-unused-vars pre-existente em master)
- Onde: packages/cli/src/agent/sync/prune.mjs:45
- Sintoma: pnpm exec eslint packages/cli/src/agent/sync/prune.mjs reporta 'findNestedWorktrees is defined but never used'; import remanescente desde que prune delegou nested worktrees ao reconcileWorktrees (worktrees.mjs:160 chama internamente); ja presente em origin/master, fora do escopo da issue #398
- Fix: remover findNestedWorktrees do import na linha 45 de prune.mjs (funcao continua exportada de worktrees.mjs para os testes que a usam diretamente)
- Casa: #398
- Verificado: sim · 2026-12-15 · `findNestedWorktrees` ausente dos imports de `prune.mjs` (grep = 0)

### [P1] suite-testes-quebrada-origin-master-398 — Suite node --test de packages/cli tem 7 falhas pre-existentes em origin/master (2 imports quebrados + 5 testes desalinhados)
- Origem: resultado-errado
- Onde: packages/cli/src/agent/sync/workspace.mjs:import platform.mjs; packages/cli/src/setup/lib/personas-renderer.mjs:28; test/hooks-command-verbs|pretool-package-manager|session-rehydrate|personas-renderer|setup-run-claude
- Sintoma: node --test em packages/cli reporta 7 falhas ja presentes em origin/master: (1) workspace.mjs importa src/lib/platform.mjs que NAO EXISTE no repo (ERR_MODULE_NOT_FOUND); (2) personas-renderer.mjs importa applyModelLine de setup/run/claude.mjs que NAO exporta esse simbolo; (3) hooks-command-verbs, pretool-package-manager e session-rehydrate falham no load/alinhamento com templates/claude/hooks atualizados. Verificado durante gates da issue #398: diff do branch vs origin/master contem apenas os 6 arquivos da issue
- Fix: criar src/lib/platform.mjs ou remover o import de workspace.mjs; mover/exportar applyModelLine de onde realmente mora; realinhar os 3 testes de hooks-template com o comportamento novo dos templates
- Casa: #398
- Verificado: sim · 2026-12-15 · imports corrigidos (`lib/platform.mjs` existe; símbolos exportados); lotes 99/99 + 19/19 na auditoria

### [P1] sync-done-cleanup-fragil-windows — sync done cleanup falha em arquivo nul/cwd travado (Windows) e deixa esqueleto fora do git worktree list, sem prune nem Dica
- Origem: resultado-errado
- Onde: packages/cli/src/github/sync/done.mjs:506,516-520,839
- Sintoma: No ciclo #398 (PR #452) o cleanup pos-merge falhou: (a) arquivo packages/cli/nul (nome reservado Windows, lixo de redirecimento) manteve a worktree suja/indeletavel — cru.log mostra 4 tentativas rm entre 15:09-15:36Z; (b) cwd de outro shell dentro da worktree deu Permission denied no git worktree remove; (c) o diretorio virou esqueleto fora do git worktree list (so agent check list o viu como orphan-empty); (d) a branch local feat/issue-398 SOBROU — o delete usa branchBase=issue-398 (basename) que nunca casa branch prefixada feat/issue-N, confirmado: branch ainda existe no repo; (e) em falha o comando sai SEM rodar git worktree prune e imprime a dica errada '(use --no-cleanup para pular)' (linha 839), o oposto do util
- Fix: Em falha do worktree remove: rodar git worktree prune + sugerir senescal agent sync prune (que ja remove orphan-empty/dangling, PRUNABLE_KINDS) em vez da dica --no-cleanup; retry com --force quando so ha untracked; deletar branch pelo nome CHEIO (wt.branch) e nao basename; detectar arquivo reservado Windows (nul/con/prn...) e avisar remocao via path UNC
- Casa: #398
- Verificado: sim · analista 2026-08-07 · cru.log 15:09-15:36Z e 17:00Z + leitura done.mjs origin/master 5ec8e6a + branch feat/issue-398 ainda presente local

### [P2] sync-done-worktree-nao-refresca-master — sync done de worktree secundaria pula refresh do master local sem Dica — master e dir principal ficam para tras
- Origem: resultado-errado
- Onde: packages/cli/src/github/sync/done.mjs:780-798
- Sintoma: sync done do PR #452 rodado de worktree secundaria mergeou no GitHub mas saiu com 'Sync local de master desabilitado (worktree secundaria); pulando detach/branch-force' — sem fetch, sem avancar o ref master, sem Dica de recuperacao; o dir principal ficou detached em checkout velho (perigo conhecido: checkout velho faz features mergeadas parecerem inexistentes). O orquestrador precisou checar o atraso na mao (cru.log 16:57Z: git fetch + rev-list master...origin/master). No modelo master-fixo master nao esta com checkout em lugar nenhum, entao avancar o ref seria seguro (agent sync merge ja faz isso de worktree)
- Fix: No ramo syncLocal=false: (a) emitir Dica apontando senescal agent sync detach (ou sync done de novo no dir principal); (b) ideal: best-effort fetch + detachAtRef no ROOT principal mesmo rodando de worktree (detachAtRef ja existe e e o que o proprio syncLocal usa), pois master sem checkout em nenhuma worktree pode avancar sem risco
- Casa: #398
- Verificado: sim · analista 2026-08-07 · leitura done.mjs origin/master 5ec8e6a + cru.log 16:57Z (checagem manual de master atrasado pos-merge)

### [surface] gh-pr-merge-stderr-detached-ruido — gh pr merge vaza 'could not determine current branch' no output do sync done apos o pre-detach (ruido que parece erro)
- Origem: resultado-errado
- Onde: packages/cli/src/github/sync/done.mjs:706-708,738,740-746
- Sintoma: No ciclo #398 (PR #452) o stderr do gh pr merge vazou 'could not determine current branch' no output do sync done. Causa: o proprio done.mjs detacha o working dir antes do merge (linha ~708, manobra correta pra nao perder a branch no --delete-branch); com HEAD detached o gh nao consegue determinar a branch atual no cleanup local e cospe o erro, que o catch (linha ~746) re-imprime junto com 'reportou erro no cleanup local, mas o PR esta MERGED'. Esperado e tratado, mas aparece como erro e pode assustar/agitar o agente sem necessidade
- Fix: Classificar esse stderr conhecido quando o estado confirma MERGED (rebaixar pra info limpo, sem o stderr cru), ou espelhar a logica de planBranchDeletion tambem pro caso detached: nao depender do cleanup LOCAL do gh quando o proprio done.mjs detachou o dir
- Casa: #398
- Verificado: sim (parcial) · analista 2026-08-07 · caminho de codigo done.mjs origin/master 5ec8e6a + observacao direta no ciclo #398; sem reproducao offline

### [P1] worktreestatus-walkup-vaza-entre-worktrees — worktreeStatus sem guarda de toplevel: git sobe do dir degradado ate o repo principal e sujidade e atribuida ao agente errado (remove/finish recusam com motivo falso)
- Origem: resultado-errado
- Onde: packages/cli/src/agent/lib/worktree.mjs:489-493 (worktreeStatus), :536 (agentFiles); call-sites agent/sync/remove.mjs:66, agent/sync/finish.mjs:53
- Sintoma: No ciclo #398, agent sync remove contra o dir esqueleto da worktree i398 (sem .git, fora do git worktree list) recusou sem --force reportando 'mudancas nao-commitadas' que eram do REPO PRINCIPAL: worktreeStatus roda git status --porcelain com cwd no path alvo sem confirmar que o path ainda e uma worktree real; sem .git, a descoberta de repo do git SOBE a arvore ate o repo raiz e o status do repo principal vira status do agente morto. Consequencias: remove/finish recusam com motivo falso (bloqueando cleanup legitimo ou induzindo --force as cegas); agentFiles (worktree.mjs:536, radar de colisao) atribui arquivos do repo principal ao agente degradado. Mecanismo DISTINTO do P0 senescal-root-vaza-entre-worktrees (la e a env SENESCAL_ROOT; aqui e repo-discovery do git) — mesma familia, fix em lugar diferente
- Fix: Guarda em worktreeStatus/agentFiles: confirmar que wtPath e raiz de worktree antes de confiar no git status (git rev-parse --show-toplevel no cwd == wtPath, ou cross-check com git worktree list); se nao for, tratar como exists-sem-status (clean) ou reportar 'dir degradado, status indisponivel' em vez de subir a arvore
- Casa: #398
- Verificado: sim · analista 2026-08-07 · leitura worktree.mjs:489-493/536 + remove.mjs:66 origin/master 5ec8e6a + episodio do remove recusando dir vazio no ciclo #398

### [P2] sync-done-rest-delete-falha-reporta-sucesso — sync done: delete do branch remoto via REST falha silencioso (log.warn) e branchNote final reporta 'remoto deletado via REST' baseado no PLAN, nao no resultado
- Origem: resultado-errado
- Onde: packages/cli/src/github/sync/done.mjs:750-763 (origin/master d064dea)
- Sintoma: No ciclo #398 (PR #452, merged 2026-08-07 16:56Z) o sync done rodou ate o fim (output 'Sync local de master desabilitado' observado — ver flaw sync-done-worktree-nao-refresca-master) mas o branch remoto feat/issue-398 SOBROU orfao — confirmado vivo via git ls-remote origin em 2026-08-07 as 19:15Z. Caminho: head com checkout em worktree → plan.deleteRemoteViaRest=true → gh api DELETE dentro de try/catch que so faz log.warn em falha; em seguida branchNote e computado de plan.deleteRemoteViaRest (intencao), nao do resultado — o output final reporta 'merged (--merge); branch remoto deletado via REST' mesmo quando a chamada REST acabou de falhar. Mesma classe de report-desonesto que a flaw RESOLVIDA sync-done-delete-branch-worktree devia ter eliminado ('nunca reportar delete-branch se nao ocorreu') — residuo no caminho de falha. O orfao so apareceu porque o orquestrador checou na mao (cru.log 17:37-17:38Z: git branch -r + ls-remote). Causa-raiz da falha REST naquele ciclo desconhecida: o warn foi engolido sem rastro. Recuperacao existe: sync cleanup ja cobre o orfao (dry-run 2026-08-07 listou feat/issue-398 [merged])
- Fix: Capturar o resultado real da chamada REST (ok/falha) e computar branchNote dele, nao do plan; em falha reportar 'branch remoto NAO deletado (REST falhou: <motivo>) — rode: senescal github sync cleanup'; opcional: 1 retry do REST antes do warn
- Casa: #398
- Verificado: sim · analista 2026-08-07 · ls-remote origin feat/issue-398 vivo + leitura done.mjs d064dea:750-763 + episodio ciclo #398

### [P2] reconcile-closed-issues-nao-cura-board-drift — reconcile --closed-issues cura só pipeline:* órfã; board drift (CLOSED mas In Progress) só é curado pelo reconcile plain dentro da janela de PRs merged
- Origem: resultado-errado
- Onde: packages/cli/src/github/sync/reconcile.mjs
- Sintoma: check context reportou board drift de #371 e #436 (CLOSED mas In Progress no board) e sugeriu 'sync reconcile --closed-issues'; o comando rodou e respondeu 'Nenhuma issue CLOSED com pipeline:* órfã' sem tocar no board. A cura real veio do reconcile plain (janela merged:>=2026-08-01, move issues vinculadas a PRs). Issues fechadas fora da janela ou sem PR vinculado seguem drifted.
- Fix: Fazer reconcile --closed-issues também mover para Done no board as issues CLOSED que estão In Progress (independente de janela/PR), ou unificar a cura de board num único modo; atualizar a Dica do check context para o comando que realmente cura
- Casa: #455
- Verificado: sim · 2026-12-15 · `--closed-issues` une label órfã + board drift (#519) em `sync/reconcile.mjs`

### [surface] next-command-defasado-pos-pr-criado — next_command pós-review approve segue sugerindo sync push/sync pr mesmo com o PR já criado (re-dispara create e gera ruído 'already exists')
- Origem: resultado-errado
- Onde: packages/cli/src/github/sync/review.mjs
- Sintoma: No ciclo #455 o pr-reviewer aprovou e o hint do sync review mandou 'sync push / sync pr', mas o PR #456 já existia (criado antes da review, fluxo orquestrador). Re-rodar sync pr tenta gh pr create de novo e produz o ruído 'already exists' já documentado em memória (retry re-dispara create; o passo Review é abortado junto).
- Fix: next_command do review approve checar se já há PR aberto para a branch (check reviews/context já resolve) e sugerir direto sync done quando existir
- Casa: #455
- Verificado: sim · 2026-12-15 · `reviewNextCommand` (#515) em `sync/review.mjs` aponta `sync done` com PR aberto

### [P1] pre-push-check-hardcoded-monorepo-quebra-consumidor — github check pre-push hardcoda pipeline do monorepo senescal + ENOENT do pnpm no Windows
- Origem: resultado-errado
- Onde: packages/cli/src/github/check/pre-push.mjs:97-103 (antigo); packages/cli/src/lib/run.mjs:31 (spawn)
- Sintoma: runAllChecks rodava sempre pnpm --filter senescal/vscode, workspaces que só existem no monorepo do senescal — em qualquer repo consumidor o filtro não existe e o check falha sempre; adicionalmente spawn('pnpm', ..., {shell:false}) não resolve o shim .cmd do pnpm no Windows (ENOENT), fail-closed bloqueando push mesmo com lint/test ok
- Fix: planChecks(cwd) detecta o monorepo via package.json#name==='senescal-monorepo' (estrutural, não depende de config.json por-clone); em qualquer outro repo monta o plano a partir dos scripts reais do package.json da raiz (lint/test) + tsconfig.json (tsc), plano vazio quando nada existe; runCheck usa resolveSpawn (lib/run.mjs, exportado) pra envolver pnpm com cmd /c no win32
- Casa: app-layer/f2
- Verificado: sim · 2026-09-11 · node --test packages/cli/test/pre-push.test.mjs + test/run-resolve-spawn.test.mjs (18 casos) — inclui execução real de pnpm --filter senescal lint/test via cmd /c no Windows sem ENOENT

### [P2] falhas-md-nao-commitavel — hook pre-commit bloqueia commit de .senescal/falhas.md (.md fora de docs/)
- Origem: resultado-errado
- Onde: packages/cli/hooks/pre-commit.cjs:112-158 (checkMarkdownLocation)
- Sintoma: checkMarkdownLocation só isenta AGENTS.md/README.md na raiz, .github/, .claude/ e /templates/ — .senescal/falhas.md (gravado por 'tools make flaw', fora de docs/) cai fora de toda exceção e o commit é bloqueado com 'Arquivo .md fora de docs/'
- Fix: adicionada exceção 'if (file.startsWith(".senescal/")) continue;' em checkMarkdownLocation, ao lado das demais isenções de estado/config
- Casa: app-layer/f2
- Verificado: sim · 2026-09-11 · leitura direta do fix aplicado; sem teste automatizado dedicado (checkMarkdownLocation é lógica inline não-exportada do script .cjs de pre-commit, fora do escopo desta correção)

### [P1] master-write-guard-so-bloqueia-branch-protegida — master-write-guard só bloqueia Write/Edit no dir principal em master/main/detached — gap em branch qualquer
- Origem: resultado-errado
- Onde: .claude/hooks/rules/master-write-guard.mjs (execute); packages/cli/templates/claude/hooks/rules/master-write-guard.mjs (mesmo arquivo, template)
- Sintoma: execute() só negava quando hit.entry.branch era null (detached) ou estava em DEFAULT_BRANCHES (master/main); um checkout pra uma branch EXISTENTE no dir principal (sem -b, portanto fora do escopo de protected-branch, que só intercepta commit/checkout -b/switch -c) deixava Write/Edit totalmente livres ali — violando 'isolamento de worktree por padrão' (1 escritor por working dir). Motivou incidente real relatado pelo usuário: agente editou/commitou/deu push/mergeou PR inteiro no dir principal compartilhado de um repo consumidor sem nenhum gate barrando
- Fix: removida a saída antecipada 'branch !== null && !branches.includes(branch) → return null'; agora QUALQUER branch no dir principal (protegida, detached ou outra) é bloqueada, exceto os prefixos isentos (.senescal/**); mensagem de deny diferencia os 3 casos (protegida / detached / branch qualquer)
- Casa: app-layer/f2
- Verificado: sim · 2026-09-11 · packages/cli/test/master-write-guard.test.mjs (9 casos, repos git reais em tmp dir) — cobre bloqueio em master, detached, branch arbitrária (checkout sem -b, o gap fechado), permissão em .senescal/**, permissão em worktree isolada mesmo com cwd do processo no dir principal (regressão da flaw legada 'edit-hook-ignores-worktree-target', já resolvida arquiteturalmente pela migração modular dos hooks — findContainingWorktree resolve por PATH, não por cwd)

### [P1] sync-pr-push-duplo-sem-trycatch — sync pr repete o push de sync push sem try/catch — 2ª falha derruba o plugin inteiro (bug ovo-galinha)
- Origem: resultado-errado
- Onde: packages/cli/src/github/sync/pr.mjs:220-221 (antigo, sem try/catch)
- Sintoma: sync pr sempre roda 'git push -u origin <branch>' de novo, mesmo quando 'sync push' (fluxo comum do orquestrador) já pushou o mesmo commit segundos antes; se esse 2º push falhar por qualquer motivo (branch protection, secret scanning, corrida entre agentes etc.) a exceção não era capturada e o plugin crashava como 'Erro não mapeado no plugin' em vez de reportar {ok:false, fix_hint}. Reproduzido em repo consumidor (abaline.com.br): sync push OK, sync pr logo em seguida falhou com 'failed to push some refs'
- Fix: isBranchUpToDateWithRemote(localSha, remoteSha) compara git rev-parse HEAD com a 1ª coluna de git ls-remote origin refs/heads/<branch>; se já sincronizada, pula o push (elimina a classe inteira de push redundante); senão, push dentro de try/catch retornando {ok:false, message, fix_hint} igual ao padrão já usado em sync/push.mjs
- Casa: app-layer/f2
- Verificado: sim · 2026-09-11 · packages/cli/test/sync-pr-body.test.mjs (4 casos novos para isBranchUpToDateWithRemote); node --test confirma 1657/1657 verdes

### [P2] ci-logs-sem-comando — diagnosticar CI exigia gh run view cru
- Onde: packages/cli/src/github/check/context.mjs (secao CI)
- Sintoma: diagnosticar falha de CI exigia gh run view --log-failed cru (PR #473); check context so lista nome/branch/url das falhas, sem jobs/steps
- Fix: novo plugin github check ci via REST (actions/runs + jobs) resume conclusao, jobs/steps falhados nomeados e html_url, sem logs completos (#541)
- Casa: app-layer/f1
- Verificado: sim · 2026-12-15 · node --test test/github-check-ci.test.mjs 6/6 + gate senescal github check ci (branch sem run -> mensagem acionavel)

Você tem acesso ao CLI `prismanage` deste projeto. Use-o **sempre** no lugar de comandos git/gh diretos.

## Economia de contexto — NÃO use `--json`

O output plano do prismanage é determinístico e livre de ANSI quando roda em pipe (agentes, hooks, CI). Ele já contém tudo: mensagem, detalhes e `Dica:` (fix_hint). O envelope `--json` (schema_version, duration_ms, retry_command...) só desperdiça tokens.

```bash
prismanage <domain> <action> <subcommand>          # ← forma padrão para agentes
prismanage <domain> <action> <subcommand> --json   # só quando um SCRIPT precisa parsear
```

Se a saída terminar com `Dica: ...` após um `✗` → explique a dica e proponha correção. Não corrija sem confirmar com o usuário.

## Início de sessão — SEMPRE faça isso primeiro

```bash
prismanage setup check tokens      # credenciais ok? (falhe aqui, não no meio da operação)
prismanage github check context    # branch, PR, task, reviews, build
prismanage github check queue      # próxima issue READY do milestone ativo (siga o "→ próximo:")
```

Três chamadas baratas e você sabe exatamente onde está e qual o próximo passo — sem redescobrir nada.

## Descoberta de comandos — SEMPRE faça isso quando não souber o subcommand

```bash
prismanage list                    # todos os plugins
prismanage list github             # filtra por domínio
prismanage github sync             # lista os subcommands de um action
prismanage github sync subtasks --help   # uso detalhado de um subcommand
```

**Não adivinhe nomes de comando** — `--help` em qualquer subcommand mostra o uso sem executar nada.

## Regras de uso

1. **Início de sessão** → `prismanage github check context` antes de qualquer ação
2. **Comando desconhecido** → `prismanage list <domain>` ou `<comando> --help` antes de adivinhar
3. **Nunca use `git push`** → use `prismanage github sync push`
4. **Nunca use `gh pr list`** → use `prismanage github check reviews`
5. PR, review ou comentário mencionado → rode `prismanage github check reviews` primeiro
6. Operações destrutivas (sync done, merge) → `--dry-run` primeiro para confirmar
7. `--verbose` em check plugins mostra detalhes extras (inline comments, tasks de PRD, etc.)
8. Issues aceitam referência determinística: `#15` ou `15` (número) em vez de substring de título

## Scaffold de especificações — `prismanage docs make spec`

Specs novas NÃO são criadas na mão — a IA **preenche** templates do sistema. Para criar o núcleo de uma feature em `docs/especificacoes/<feature>/`:

```bash
prismanage docs make spec <feature>
```

Estampa o núcleo (`prd/ears/tasks/status/decisions/context`) a partir de `prismanage/templates/specs/` — **determinístico e idempotente** (não sobrescreve arquivo já preenchido). Flags:

- `--title "<...>"` — título-base (default: Title-Case do `<feature>`)
- `--owner "<...>"` · `--branch "<...>"` (default: branch atual) · `--prefix "<...>"` (EARS, ex.: BE)
- `--with-runbook` — cria também `runbook.md` (opcional: só features com deploy/flag/secret/cron)
- `--overwrite` — regenera arquivos existentes · `--dry-run` — lista sem escrever

Depois é só **preencher** o conteúdo. A convenção (núcleo obrigatório, enum de status) vive no bloco `specs` do `.prismanage/config.json`; valide com `docs check conventions` e veja o painel com `docs check prds`.

## Issues GitHub automáticas (3 níveis)

Cria e rastreia issues GitHub automaticamente a partir de violações de check plugins.

### Nível 1 — Criar issues ricas

```bash
# A partir de flags diretas
prismanage github make issue --title "Bug: X" --severity error --dry-run
prismanage github make issue --title "TG-03 — Ledger" --milestone 2 --body "..."

# Flags disponíveis
--title <string>      Título da issue (obrigatório)
--body <string>       Corpo raw (sobrepõe o gerado automaticamente)
--severity <s>        error | warn | info  (default: warn)
--labels <l1,l2>      Labels explícitas (mergeadas com o mapeamento de severity)
--assignee <user>     Assignee (default: issues.default_assignee do config)
--milestone <n|txt>   Milestone por número (2, #2) ou substring do título
--dry-run             Preview sem chamar o gh
```

Config em `.prismanage/config.json` bloco `issues`: `labels` (mapa severity→label), `default_assignee`, `title_prefix`.

### Sub-issues — `github sync subtasks`

Issues pai aceitam **número** (`15`, `#15` — determinístico, preferido) ou substring de título. Issues fora do Projects board também são resolvidas (fallback para o repositório).

```bash
prismanage github sync subtasks 3                    # lista sub-issues da #3
prismanage github sync subtasks 3 --link 15          # vincula #15 como sub-issue da #3
prismanage github sync subtasks 3 --create "TG-05 — ..."  # cria sub-issue (herda labels/milestone/assignees)
```

### Pipeline determinístico — o CLI decide, o agente executa

Cada comando emite `→ próximo:` com o passo seguinte — **siga-o em vez de decidir**:

```bash
prismanage setup check tokens                   # PREFLIGHT: valida gh + npm ANTES de operar (não perca tempo com auth quebrada)
prismanage github check queue [--milestone N]   # fila topológica (deps nativas + "Depende de: #N");
                                                # exclui guarda-chuva; mostra estado {pipeline:*}; aponta a próxima READY
prismanage github check playbook <n>            # gate: a issue é executável? (seções + gates + milestone)
prismanage github check gates <n>               # roda os comandos do bloco ```gates da issue (read-only)
prismanage github sync start <n>                # issue EXISTENTE: branch <tipo>/issue-<n> + pipeline:implementing
prismanage github sync state <n> <estado>       # estado como label exclusiva (spec|ready|implementing|fix-1|fix-2|review|escalated)
prismanage github sync deps --milestone N       # "Depende de: #N" (texto) → dependências NATIVAS do GitHub
prismanage github check ears [--milestone N]    # rastreabilidade: EARS da descrição do milestone ↔ issues
prismanage github make milestone-from-spec <feature> --fase N --create   # milestone gerado da spec (parsing puro)
```

Ciclo por issue: `queue` → `playbook` → `start <n>` → implementar (sonnet) → `gates` → commit → `push` → `pr` → review (opus) → `sync review` → `done`. A dependência entre issues é objeto nativo do GitHub (blocked_by), o estado é label `pipeline:*` (retomável após crash) e o milestone nasce da spec por parsing determinístico.

## Issues como playbook para subagentes

**Política de papéis — FIXA e determinística** (cada papel herda o modelo da sessão, sem pin):

| Papel | Agente | Kimi Code |
|---|---|---|
| Planejar / preencher specs+issues (escalonamento) | `spec-planner` | `plan` |
| Implementar código de produção | `github-implementor` | `coder` |
| Revisar diff (crítico) | `pr-reviewer` | review |

**Planejamento por padrão é direto:** no caso comum, VOCÊ (orquestrador) escreve a issue-playbook — sem convocar o `spec-planner`. Escale para ele em ambiguidade, arquitetura complexa ou reprovação repetida (3ª falha) — aí sim ele lê o código real, decide arquitetura — **ports & adapters, factory/registry, ISP, DRY, data layer isolada, sempre expansível** — e escreve/corrige a issue-playbook. O implementador segue a issue à risca e PARA em ambiguidade. O revisor bloqueia bug E violação de arquitetura. A issue é o contrato entre os três: tudo que o implementador precisa deve estar NELA, não na memória de sessão.

**Toda issue destinada a subagente deve conter:**

1. **Contexto parseado** — trechos reais dos arquivos relevantes (interfaces, modelos, assinaturas), não só paths. O implementador não deve precisar "descobrir" o estado atual.
2. **Especificação exata** — para schema: o DDL Prisma completo a adicionar. Para código: assinaturas de funções e contratos de tipos esperados.
3. **Arquivos a tocar** — lista explícita `criar:` / `alterar:` / `NÃO tocar:`.
4. **Critérios de aceite verificáveis** — comandos que o agente roda para se autovalidar (`pnpm exec tsc --noEmit`, `pnpm test <path>`, `prisma validate`).
5. **Perguntas bloqueantes** — "se X for ambíguo, PARE e comente na issue" (evita que o implementador improvise).
6. **Dependências e ordem** — `Depende de: #N` no corpo; a issue pai lista a ordem de execução das sub-issues.

**Ordem de orquestração (issue pai):**

```
0. Escreva/valide a issue-playbook você mesmo (padrão); Agent(spec-planner) só
   em ambiguidade, arquitetura complexa ou reprovação repetida (3ª falha)
1. prismanage github sync start "<titulo da sub-issue>"   → branch + In Progress
   prismanage github sync state N implementing --note "<setup>" --actor orquestrador
2. Agent(github-implementor) com `#N + papel (implementor) + task + branch` — você NÃO cola o BODY na sua janela; o subagente auto-carrega o contexto no 1º passo via `prismanage github check packet #N --role implementor` (recorte determinístico por papel; fallback do subagente se degradar: `gh issue view #N --json state,body`)
   ↳ ok:false (ambiguidade) → volta ao spec-planner, NÃO force o implementor
   ↳ ao terminar: prismanage github sync state N review --note "<resumo desvios>" --actor implementor
3. Gates objetivos: tsc --noEmit · testes · prisma validate (se schema)
4. Agent(pr-reviewer) no diff (auto-carrega o contrato no 1º passo via `prismanage github check packet #N --role pr-reviewer` — você não cola o body) → grava findings em review-c1.md e roda:
   prismanage github sync review N --verdict needs_fixes --cycle 1 --body-file review-c1.md
   prismanage github sync state N fix-1 --note "<resumo 1 linha>" --actor pr-reviewer
   ↳ needs_fixes → fixer lê comentário review diretamente da issue (ponteiro, não paste)
                   "leia o comentário review c1 da issue #N e aplique as correções"
                   (máx. 2 ciclos; 3ª falha → spec-planner)
   ↳ reject → spec-planner re-especifica
   ↳ approve → next_command sugere sync push / sync pr
5. prismanage github sync pr → prismanage github sync done --dry-run → done
6. Próxima sub-issue (respeitar Depende de:)
```

### Atores nos comentários — `sync state` e `sync journal` com `--actor`

Todo comentário de agente no diário identifica o papel. Papéis disponíveis:

| Papel | Quando usar |
|---|---|
| `spec-planner` | spec-planner escrevendo |
| `implementor` | github-implementor escrevendo |
| `pr-reviewer` | pr-reviewer escrevendo |
| `orquestrador` | orquestrador coordenando |
| `humano` | ação humana |

```bash
prismanage github sync state N implementing --note "setup completo" --actor orquestrador
prismanage github sync journal N --stage implementing --text "decisão X" --actor implementor
prismanage github sync state N review --note "gates verdes; desvios: nenhum" --actor implementor
prismanage github sync state N fix-1 --note "2 bugs encontrados" --actor pr-reviewer
```

Override do mapa modelo via `.prismanage/config.json`:
```json
{ "journal": { "actors": { "qa-bot": "gemini" } } }
```
O bloco mescla sobre o default (spread), não substitui.

Sub-issues independentes podem rodar em paralelo via `prismanage agent sync start` (worktrees isoladas); dependentes rodam em série na mesma branch ou em branches encadeadas.

### Nível 2 — Verificar issues vs PR (pré-push)

```bash
prismanage github check pr-issues
```

Antes de criar o PR, mostra:
- **Resolve:** issues abertas referenciadas no nome da branch ou em mensagens de commit (`#N`)
- **Conflito (heurística):** issues abertas com palavras em comum com a branch (máx. 3)
- **Não relacionadas:** contagem de issues abertas restantes

Roda automaticamente no `pre-push` (configurado em `when: ['manual', 'pre-push']`).

### Nível 3 — Board (aguardando `read:project`)

`prismanage github sync issue-project <number>` — deferido até o token ter escopo `read:project`.

## Delegação autônoma de tarefas — workflow `agent-task`

Para delegar uma tarefa de código de forma **totalmente automática** (sem gerenciar worktrees manualmente), use o workflow `agent-task`:

```javascript
Workflow({ name: 'agent-task', args: { task: "...", context: "..." } })
```

O workflow tem duas fases:

1. **Execute** — agente executor roda em worktree isolada (`isolation:"worktree"` do Agent SDK). Implementa, testa (`tsc --noEmit`), commita. A worktree é destruída automaticamente se não houver mudanças; se houver commits, a branch é retornada.
2. **Review** — bug hunter faz `git diff origin/master...<branch>`, revisa lógica, tipos, segurança e retorna `verdict: approve | needs_fixes | reject`.

Retorna `{ branch, ready_to_merge, next_steps }`. Se `ready_to_merge: true`, crio o PR; se `needs_fixes`, corrijo na branch antes.

**Quando usar `agent-task` vs `prismanage agent`:**

| Cenário | Use |
|---|---|
| Tarefa autônoma única (eu delegando para mim mesmo) | `agent-task` workflow |
| N agentes paralelos em tarefas simultâneas | `prismanage agent sync start` |

`agent-task` não acumula órfãos, não precisa de registro em config, ciclo de vida é 100% gerenciado pelo SDK.

---

## Trabalho paralelo — múltiplos agentes no mesmo projeto (`prismanage agent`)

Quando **mais de um agente** (mais de uma aba do Claude Code) precisa trabalhar ao mesmo tempo, NÃO editem o mesmo working dir — vocês se atropelam. Cada agente trabalha numa **git worktree + branch isolada** (`agent/<nome>` em `worktrees/<nome>/`), compartilhando o mesmo `.git`. Merge é **local** (sem remoto).

```bash
# Criar um agente (branch agent/<nome> + worktree worktrees/<nome>)
prismanage agent sync start <nome> --task "o que vai fazer"
#   → abra uma aba do Claude Code com cwd em worktrees/<nome> e trabalhe lá

# Ver agentes ativos e estado (sujo, ahead/behind, órfão)
prismanage agent check list

# RADAR de colisão — arquivos tocados por 2+ agentes (rode antes de integrar)
prismanage agent check status
prismanage agent check status <nome>   # detalhe de um agente

# Prever conflitos do merge SEM tocar em nada
prismanage agent sync merge <nome> --dry-run

# Integrar na branch de integração (master). Se master estiver em uso por
# outra worktree (ex.: aba principal), devolve 'pending' e NÃO move nada.
prismanage agent sync merge <nome>

# Integrar + encerrar (remove worktree + apaga branch)
prismanage agent sync finish <nome>

# Descartar um agente SEM integrar (abandona o trabalho; --force se houver pendência)
prismanage agent sync remove <nome> --force
```

**Garantias de segurança:** os merges nunca tocam o working dir principal nem a worktree de outro agente. `merge`/`finish` só avançam `master` automaticamente quando ele **não** está com checkout em nenhuma worktree; se estiver, reportam `pending`. `remove` recusa descartar trabalho não integrado sem `--force`.

### Modelo master-fixo (recomendado p/ multi-agente)

A causa do `pending` é o **dir principal segurar `master` como branch checked-out**. No modelo *master-fixo*, **nenhuma working tree segura `master`** — ele é só um ref-alvo de integração. Assim os merges de agente **sempre** avançam (zero `pending`), e some o "dir principal em master" onde sessões/Kimi se atropelam.

```bash
# Na aba principal: detacha o dir principal no topo de master (libera o ref).
# Re-rode após merges p/ atualizar a árvore principal (refresh).
prismanage agent sync detach
```

Regras do modelo:

- **`master` nunca é checked-out** numa worktree → `agent sync merge/finish` sempre dão ff.
- **Cada agente** (inclusive a sessão "principal") trabalha numa **worktree própria** com ref próprio (`agent/<nome>`) — nunca detached puro (commit sem ref vira dangling).
- ⚠️ **Limite:** isto **não** impede tecnicamente um 2º CLI (ex.: Kimi, que não roda os hooks do Claude) de colidir se apontado pro **mesmo** dir. A barreira real continua sendo *1 worktree por CLI*; o master-fixo só remove a tentação de trabalhar no dir principal. Ver hooks em `.claude/hooks/` e o skill `prismanage-guard`.

**Config** (em `.prismanage/config.json`, bloco `agents`): `worktreesDir` (default `worktrees`), `integrationBranch` (default `master`), `branchPrefix` (default `agent/`). O dir `worktrees/` é gitignorado (paths locais da máquina).

### Sincronização automática com o remoto (`git.autoSync`)

Regra de ouro multi-agente: **auto-`fetch` sim, auto-`pull`/`checkout` no working dir principal jamais** — `fetch` só mexe em refs/object-store (seguro com árvore suja e compartilhada entre worktrees); `pull`/`checkout` no root é perigoso quando outra aba está editando.

Governado pelo bloco `git` em `.prismanage/config.json` (`autoSync` default `true`, `remote` default `origin`). Com `autoSync` ligado:
- **`agent sync start`** faz `git fetch` e cria a worktree a partir de **`origin/<integrationBranch>`** (nasce atualizada, mesmo que o `master` local esteja velho). Desligue numa chamada com `--no-sync`, ou force uma base com `--base <ref>`.
- **`github sync done`** troca o antigo `git checkout master && git pull` por `git fetch` + fast-forward **só se** você estiver em `master` com a árvore limpa; caso contrário, só sincroniza o remote-tracking sem tocar a working tree.

### Guarda automática anti-colisão (não precisa lembrar de rodar)

Regra de ouro: **1 sessão por working dir**. Para não depender de ninguém lembrar, há guardas automáticas:

- **`SessionStart` hook** (`.claude/settings.json` → `.claude/hooks/session-guard.mjs`): no início da sessão, avisa se o dir PRINCIPAL está em risco (branch protegida / árvore suja / atrás da integração) e manda abrir worktree.
- **`PreToolUse` hook** (`.claude/hooks/pretool-guard.mjs`): **bloqueia** `git stash/pull/merge/rebase/checkout/switch/reset --hard` quando o dir principal está sujo (foi o que gerou o conflito de stash-pop). Worktree isolada não é bloqueada (lá o agente é dono da árvore). Fail-open: bug no guard nunca trava trabalho legítimo.
- **Checar manualmente:** `prismanage agent check session`.
- **Git hooks (branch-protection + pre-push):** ative UMA vez por clone com `prismanage setup run hooks` (seta `core.hooksPath=prismanage/hooks`). ⚠️ É config local compartilhada entre todas as worktrees do mesmo `.git`. `pre-commit` roda lint+build (precisa das deps do app); use `--no-verify` só quando justificado.

## Automações ativas (não precisam de comando manual)

| Gatilho      | O que roda automaticamente                                                |
|--------------|---------------------------------------------------------------------------|
| `pre-commit` | conventions, project-link, console.log check, prettier, build             |
| `pre-push`   | PR validation + plugins `when: ["pre-push"]` (ex: frontmatter) + reviews  |
| `post-commit`| schemas-jsonld (se .mdx/.tsx mudou) + api-json (se entities mudou)        |

Os plugins com `when: ["pre-commit"]`, `when: ["pre-push"]` ou `when: ["post-build"]` já são executados automaticamente — só chame manualmente quando quiser rodar fora do ciclo normal.

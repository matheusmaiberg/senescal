---
name: senescal
description: |
  Contexto específico do projeto {{REPO_NAME}} para uso do CLI senescal — WORKDIR, REPO, comandos mais usados, convenções de branch/commit/PR e invariantes do repositório. Carregue SEMPRE que for trabalhar neste repositório com o CLI senescal: "cria uma issue", "abre o PR", "qual a fila", "erro de push", "sync done travou", "qual o próximo passo". Tarefa orquestrada ponta-a-ponta com subagentes (da issue ao merge) NÃO é esta skill — é a skill senescal-orchestrator.
senescal_version: {{SENESCAL_VERSION}}
agent_revision: 2
---

> **Fonte única (canônica).** Este skill é a referência canônica de **ambiente**
> (WORKDIR/REPO), **convenções** (branch/commit/PR) e **invariantes** do repositório.
> Os outros docs do senescal não devem re-declarar esses blocos — devem apontar
> para cá. Runbook operacional (fluxo passo a passo, agentes paralelos, automações):
> comando `/senescal` (`.claude/commands/senescal.md`). Orquestração de ciclo de
> issue: `.claude/skills/senescal-orchestrator.md`.

## Declarações de ambiente

```
REPO    = {{REPO}}
```

`WORKDIR` (raiz do worktree PRINCIPAL do repo) não é um valor fixo — resolva em
runtime a cada sessão (funciona de qualquer diretório do repositório, inclusive
de dentro de uma worktree; portável entre máquinas/clones):

```bash
WORKDIR="$(git worktree list --porcelain | head -n 1)"; WORKDIR="${WORKDIR#worktree }"
```

(PowerShell, ambiente Windows: `$WORKDIR = ((git worktree list --porcelain)[0] -replace '^worktree ','')`. Sem `sed` — não repita outras resoluções; esta é a única definição.)

**Atenção (contrato do Bash tool):** cada bloco de comando abaixo pode rodar
num shell NOVO — variáveis de ambiente não sobrevivem de um bloco para o
outro. Blocos que precisam do `$WORKDIR` principal repetem a linha única de
resolução acima antes de usá-lo; nunca reaproveite um `$WORKDIR` "herdado" de
um bloco anterior. Comandos dentro da sua própria worktree (commit/stage)
rodam com cwd nela e não precisam resolver o principal.

Todo comando `git -C` deve usar esse `$WORKDIR` como raiz. Nunca use caminhos relativos em subagentes — use sempre o caminho absoluto.

## CLI senescal

O comando global está disponível no PATH:

```bash
senescal <domain> <action> <subcommand> [flags]
```

Se precisar invocar explicitamente a versão do repositório (por exemplo, em subagentes ou quando o PATH não está garantido), repita a linha única de resolução do `$WORKDIR` (seção acima) e use o caminho absoluto:

```bash
WORKDIR="$(git worktree list --porcelain | head -n 1)"; WORKDIR="${WORKDIR#worktree }"
node "$WORKDIR/packages/cli/bin/senescal.mjs" <domain> <action> <subcommand> [flags]   # CLI do repo (global: npm i -g @matheusmaiberg/senescal)
```

Use `--json` apenas quando for encadear a saída em outro comando (pipe) ou quando precisar de saída machine-readable. Exceção: `senescal list` não tem `--json` — seu formato compacto já é pensado para IA e sai sem ANSI fora de um TTY.

## Início de sessão obrigatório

Antes de qualquer ação, rode os 3 comandos do AGENTS.md, nesta ordem — e nada mais:

```bash
senescal setup check tokens
senescal github check context
senescal github check queue
```

`github check context` retorna em uma chamada: branch atual, PR aberto, task In Progress, reviews pendentes, build age e todos os milestones do repositório (ativo destacado). Fonte canônica desta sequência: seção "Início de sessão" do `AGENTS.md` na raiz.

## ⚠️ Invariante: isolamento de agentes que editam arquivos

**1 escritor por working dir.** Qualquer agente/subagente que **edita ou commita** arquivos DEVE rodar isolado — **nunca** no working dir principal compartilhado. Outra sessão/aba pode estar escrevendo lá ao mesmo tempo e vocês se atropelam **sem nenhum hook barrar**: os guards só bloqueiam verbos git de *sync* (`stash/pull/merge/rebase/checkout/switch/reset`) numa árvore suja — eles **não** interceptam `Write`/`Edit`/`git add`/`git commit`. Um `git add -A` de um agente engole o trabalho não-commitado de outra sessão para dentro do seu PR.

- **Tarefa única autônoma** → workflow `agent-task` (já roda o executor com `isolation:'worktree'`).
- **Workflow custom** → todo `agent(...)` que **implementa/commita** leva `isolation:'worktree'`. Planejamento/revisão são read-only e não isolam.
- **Cadeia de issues dependentes** (milestone; `Depende de: #N`) → isole o **pipeline inteiro** numa worktree dedicada (`senescal agent sync start <nome>`) e rode a série lá. Per-agente-worktree quebraria a cadeia.
- **Stage sempre por arquivo específico** (`git add <arquivo>`), **nunca `git add -A`** — mesmo isolado, é a segunda barreira contra engolir trabalho alheio.
- **Antes de qualquer impl workflow no dir principal:** `senescal agent check list` + `git status` limpo. Árvore suja com trabalho de outro contexto = **PARE**.

## Personas & versão dos agents

Cada papel tem uma **persona nomeada** (`agents.personas` no config) — refira-se por **Nome Sobrenome (Função)**, resolvendo em runtime com `senescal agent check persona <role>`. Os agents carregam `senescal_version`/`agent_revision` no frontmatter (invisível à IA); `senescal setup run claude` **atualiza automaticamente por padrão** (força real); use `--preserve-existing` para pular arquivos já presentes. Roster completo, modos (leve × contas reais) e checklist de provisão: doc `personas-e-versionamento.md` do senescal. As skills seguem a mesma regra de versão (ver §3bis daquele doc).

## Modelo de providers

O senescal opera em **Modo A**: um `ANTHROPIC_BASE_URL` por processo do Claude Code ⇒ um endpoint por sessão. O roteamento multi-provider real é **externo** — o CCR (Claude Code Router), acessado via `ANTHROPIC_BASE_URL`; o senescal só detecta o rótulo da sessão (`ccr`/`custom`/`anthropic`/`unknown`, em `src/agent/lib/session-registry.mjs`) e não configura upstream nenhum.

- **`agents.defaultProvider` / `agents.providers` são inertes** — nenhum código os lê (sem warning, sem migração). Não configure provider por aí.
- **`persona.provider` é inerte, sem warning** — o upstream da sessão é o do `ANTHROPIC_BASE_URL` vigente, não o da persona nem do config. (O campo distinto `preferred_provider` é só hint de round-robin do registro de sessões.)
- **`persona.model` NÃO é estampado** no frontmatter do agent instalado — o renderer serializa só o frontmatter do template (o `_cfg` de model-pin é morto). Nenhum papel pina modelo: todos herdam o da sessão.
- Fonte canônica: `packages/cli/docs/providers.md` (§ Modo A e § Gate do Modo A) — não redeclare aqui.

## Comandos mais usados

### Contexto e descoberta

```bash
# Contexto completo da sessão
senescal github check context

# Listar todos os plugins disponíveis
senescal list

# Filtrar por domínio (ex: github) — já sai agrupado, com descrição, sem ANSI fora de TTY
senescal list github

# Modo roteador: só os endereços domain/action/subcommand, um por linha
senescal list --names
```

### Checks

```bash
# Reviews e PRs pendentes
senescal github check reviews

# Validar PR antes de push
senescal github check pr-issues

# Status de agentes paralelos (radar de colisão)
senescal agent check status
```

### Sync (git/PR)

```bash
# Push (nunca use git push diretamente)
senescal github sync push

# Criar PR (após push)
senescal github sync pr "<substring-do-título-da-issue>"

# Finalizar ciclo (fetch + fast-forward se limpo)
senescal github sync done
```

### Issues

```bash
# Criar issue
senescal github make issue --title "Título" --severity warn

# Issue de playbook multi-linha em milestone, com dependência sequencial
# (--body-file lê o corpo de arquivo; --milestone aceita número OU substring do
#  título; --depends-on emite a linha canônica "Depende de: #N" que a fila lê)
senescal github make issue --title "Título" \
  --body-file ./playbook.md --milestone 9 --depends-on "#623"

# Dry-run antes de criar (valida corpo, milestone e dependências sem chamar o gh)
senescal github make issue --title "Título" --body-file ./pb.md --dry-run
```

> **NÃO** use `gh issue create` para anexar milestone (o `gh` exige o título
> exato e recusa o número). O `make issue --milestone <n|texto>` resolve e anexa
> via REST por número. Para corpos ricos, `--body-file` (não `--body` inline).

### Specs e docs

```bash
# Scaffold de nova spec
senescal docs make spec <feature>

# Checar conformidade das specs
senescal docs check conventions

# Painel de PRDs
senescal docs check prds
```

### Wrangler (Cloudflare Pages / Workers)

Fonte única de verdade: `app/wrangler.toml`. O senescal espelha os environments do wrangler CLI (production, preview, dev local).

```bash
# Status completo dos ambientes (vars, bindings, autenticação, URLs)
senescal wrangler check status

# Iniciar wrangler pages dev no ambiente correto
senescal wrangler run dev [--env preview] [--port 8788] [--local]

# Deploy (production só a partir da branch master)
senescal wrangler sync deploy --env preview [--dry-run]
```

A autenticação é reutilizada do wrangler CLI (sessão local `~/.wrangler/config/cache.json` ou env var `CLOUDFLARE_API_TOKEN`). O senescal nunca copia cookies/tokens.

## Convenções de branch, commit e PR

### Branch

- Base: sempre `master` (não `main`)
- Prefixo por tipo:
  - `refactor/issue-<N>` — refatorações, melhorias internas
  - `feat/issue-<N>` — novas features
  - `fix/issue-<N>` — correções de bug
  - `docs/issue-<N>` — documentação
  - `chore/issue-<N>` — tarefas de manutenção

Nunca faça `checkout master` + `pull --rebase` + `checkout -b` no working dir **principal** (modelo master-fixo: o principal fica detached no topo de `master`). Crie a worktree + branch da issue com o ponteiro único:

```bash
senescal github sync start <N>
```

### Commit

Formato Conventional Commits:

```
tipo(escopo): descrição breve no imperativo
```

Tipos: `feat`, `fix`, `refactor`, `docs`, `chore`, `test`, `style`, `perf`

```bash
git commit -m "refactor(github): descrição breve"
```

(Com cwd = a sua worktree da issue — é pelo cwd que o CLI detecta a branch.)

### Stage de arquivos

Nunca use `git add -A` ou `git add .` — sempre adicione arquivos específicos:

```bash
git add <arquivo1> <arquivo2>
```

### PR

Crie o PR com `senescal github sync pr "<substring-do-título>"` — ele aplica o milestone **ativo** automaticamente (nunca um número fixo) e vincula a issue. Nunca crie PR com `gh pr create` cru.

## Leitura obrigatória (todos os agentes)

Antes de qualquer ciclo de issue que toque código de produção, **todos os
subagentes** (orquestrador, spec-planner, github-implementor, pr-reviewer)
devem ler na íntegra:

- **`packages/cli/docs/desacoplamento-pragmatico.md`** — plano canônico de
  arquitetura/desacoplamento. Define hotspots reais de acoplamento, convenções
  de camada, o que NÃO tocar e os princípios que o revisor cobra.

Este documento PRECEDE os princípios genéricos dos agents. Se ele conflitar
com alguma diretriz local, ele vence.

## Invariantes do repositório

| Regra | Motivo |
|-------|--------|
| Branch principal = `master` (não `main`) | Convenção do repositório |
| `git add` sempre por arquivo específico | Evita incluir `.env`, binários ou arquivos sensíveis |
| Nunca `git push` direto | Use `senescal github sync push` (sem `--json`; `--json` só em pipe) |
| Merge de PR normal (`--merge --delete-branch`), nunca squash | Política do repo, aplicada por `github sync done` |
| Nunca `--no-verify` em commits | Hooks de pre-commit devem passar; investigue a causa raiz |
| Nunca force-push em `master` | Histórico público; integração via PRs |
| Nunca interpole variáveis de shell em `gh`/`git` | Risco de injeção; use `--body-file` ou heredoc |
| Use `--json` apenas para piping/processing | A saída padrão já é legível; `--json` é útil para encadear comandos |
| Operações destrutivas sempre com `--dry-run` antes | Confirmar impacto antes de executar |

## Milestone ativo

> **Fonte de verdade — nunca hardcode aqui.** O milestone ativo muda ao longo do
> tempo; mantê-lo escrito neste doc gera drift. Sempre leia de uma destas fontes:

```bash
# Resumo da sessão (destaca o milestone ativo)
senescal github check context

# Arquivo bruto na raiz do worktree principal (resolução única da seção de ambiente)
WORKDIR="$(git worktree list --porcelain | head -n 1)"; WORKDIR="${WORKDIR#worktree }"
cat "$WORKDIR/.milestone-active.json"
```

---
name: prismanage
description: Contexto específico do projeto {{REPO_NAME}} para uso do CLI prismanage — WORKDIR, REPO, comandos mais usados, convenções de branch/commit/PR e invariantes do repositório. Carregue este skill sempre que for trabalhar neste repositório com o CLI prismanage.
---

> **Fonte única (canônica).** Este skill é a referência canônica de **ambiente**
> (WORKDIR/REPO), **convenções** (branch/commit/PR) e **invariantes** do repositório.
> Os outros docs do prismanage não devem re-declarar esses blocos — devem apontar
> para cá. Runbook operacional (fluxo passo a passo, agentes paralelos, automações):
> comando `/prismanage` (`.claude/commands/prismanage.md`). Orquestração de ciclo de
> issue: `.claude/skills/prismanage-orchestrator.md`.

## Declarações de ambiente

```
WORKDIR = {{WORKDIR}}
REPO    = {{REPO}}
```

Todo comando `git -C` deve usar esse WORKDIR como raiz. Nunca use caminhos relativos em subagentes — use sempre o caminho absoluto.

## CLI prismanage

O comando global está disponível no PATH:

```bash
prismanage <domain> <action> <subcommand> [flags]
```

Se precisar invocar explicitamente a versão do repositório (por exemplo, em subagentes ou quando o PATH não está garantido), use o caminho absoluto:

```bash
prismanage <domain> <action> <subcommand> [flags]   # CLI global (npm i -g @prismanage/cli)
```

Use `--json` apenas quando for encadear a saída em outro comando (pipe) ou quando precisar de saída machine-readable. Exceção: `prismanage list` não tem `--json` — seu formato compacto já é pensado para IA e sai sem ANSI fora de um TTY.

## Início de sessão obrigatório

Antes de qualquer ação, rode:

```bash
prismanage github check context
```

Retorna em uma chamada: branch atual, PR aberto, task In Progress, reviews pendentes, build age e todos os milestones do repositório (ativo destacado).

## Comandos mais usados

### Contexto e descoberta

```bash
# Contexto completo da sessão
prismanage github check context

# Listar todos os plugins disponíveis
prismanage list

# Filtrar por domínio (ex: github) — já sai agrupado, com descrição, sem ANSI fora de TTY
prismanage list github

# Modo roteador: só os endereços domain/action/subcommand, um por linha
prismanage list --names
```

### Checks

```bash
# Reviews e PRs pendentes
prismanage github check reviews

# Validar PR antes de push
prismanage github check pr-issues

# Status de agentes paralelos (radar de colisão)
prismanage agent check status
```

### Sync (git/PR)

```bash
# Push (nunca use git push diretamente)
prismanage github sync push

# Criar PR (após push)
prismanage github sync pr "<substring-do-título-da-issue>"

# Finalizar ciclo (fetch + fast-forward se limpo)
prismanage github sync done
```

### Issues

```bash
# Criar issue
prismanage github make issue --title "Título" --severity warn

# Dry-run antes de criar
prismanage github make issue --title "Título" --dry-run
```

### Specs e docs

```bash
# Scaffold de nova spec
prismanage docs make spec <feature>

# Checar conformidade das specs
prismanage docs check conventions

# Painel de PRDs
prismanage docs check prds
```

### Wrangler (Cloudflare Pages / Workers)

Fonte única de verdade: `app/wrangler.toml`. O prismanage espelha os environments do wrangler CLI (production, preview, dev local).

```bash
# Status completo dos ambientes (vars, bindings, autenticação, URLs)
prismanage wrangler check status

# Iniciar wrangler pages dev no ambiente correto
prismanage wrangler run dev [--env preview] [--port 8788] [--local]

# Deploy (production só a partir da branch master)
prismanage wrangler sync deploy --env preview [--dry-run]
```

A autenticação é reutilizada do wrangler CLI (sessão local `~/.wrangler/config/cache.json` ou env var `CLOUDFLARE_API_TOKEN`). O prismanage nunca copia cookies/tokens.

## Convenções de branch, commit e PR

### Branch

- Base: sempre `master` (não `main`)
- Prefixo por tipo:
  - `refactor/issue-<N>` — refatorações, melhorias internas
  - `feat/issue-<N>` — novas features
  - `fix/issue-<N>` — correções de bug
  - `docs/issue-<N>` — documentação
  - `chore/issue-<N>` — tarefas de manutenção

```bash
git -C "{{WORKDIR}}" checkout master
git -C "{{WORKDIR}}" pull --rebase origin master
git -C "{{WORKDIR}}" checkout -b refactor/issue-<N>
```

### Commit

Formato Conventional Commits:

```
tipo(escopo): descrição breve no imperativo
```

Tipos: `feat`, `fix`, `refactor`, `docs`, `chore`, `test`, `style`, `perf`

```bash
git -C "{{WORKDIR}}" commit -m "refactor(github): descrição breve"
```

### Stage de arquivos

Nunca use `git add -A` ou `git add .` — sempre adicione arquivos específicos:

```bash
git -C "{{WORKDIR}}" add <arquivo1> <arquivo2>
```

### PR

```bash
gh pr create \
  --repo {{REPO}} \
  --title "feat(escopo): título" \
  --body "Closes #<N>" \
  --base master \
  --head <branch> \
  --milestone <N> \
  --assignee matheusmaiberg
```

O `<N>` do milestone é o **ativo**, nunca um número fixo. Na prática, prefira
`prismanage github sync pr`, que aplica o milestone ativo automaticamente.

## Invariantes do repositório

| Regra | Motivo |
|-------|--------|
| Branch principal = `master` (não `main`) | Convenção do repositório |
| `git add` sempre por arquivo específico | Evita incluir `.env`, binários ou arquivos sensíveis |
| Nunca `git push` direto | Use `prismanage github sync push --json` |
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
prismanage github check context

# Arquivo bruto na raiz do repositório
cat "{{WORKDIR}}/.milestone-active.json"
```

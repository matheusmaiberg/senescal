---
name: prismanage
description: Contexto específico do projeto prismanage.ai para uso do CLI prismanage — WORKDIR, REPO, comandos mais usados, convenções de branch/commit/PR e invariantes do repositório. Carregue este skill sempre que for trabalhar neste repositório com o CLI prismanage.
---

> **Fonte única (canônica).** Este skill é a referência canônica de **ambiente**
> (WORKDIR/REPO), **convenções** (branch/commit/PR) e **invariantes** do repositório.
> Os outros docs do prismanage não devem re-declarar esses blocos — devem apontar
> para cá. Runbook operacional (fluxo passo a passo, agentes paralelos, automações):
> comando `/prismanage` (`.claude/commands/prismanage.md`). Orquestração de ciclo de
> issue: `.claude/skills/prismanage-orchestrator.md`.

## Declarações de ambiente

```
REPO    = matheusmaiberg/prismanage.ai
```

`WORKDIR` (raiz do worktree PRINCIPAL do repo) não é um valor fixo — resolva em
runtime a cada sessão (funciona de qualquer diretório do repositório, inclusive
de dentro de uma worktree; portável entre máquinas/clones):

```bash
WORKDIR="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
```

**Atenção (contrato do Bash tool):** cada bloco de comando abaixo pode rodar
num shell NOVO — variáveis de ambiente não sobrevivem de um bloco para o
outro. Todo bloco que usa `$WORKDIR` neste doc já inclui a linha de resolução
acima antes de usá-lo; nunca reaproveite um `$WORKDIR` "herdado" de um bloco
anterior.

Todo comando `git -C` deve usar esse `$WORKDIR` como raiz. Nunca use caminhos relativos em subagentes — use sempre o caminho absoluto.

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

## ⚠️ Invariante: isolamento de agentes que editam arquivos

**1 escritor por working dir.** Qualquer agente/subagente que **edita ou commita** arquivos DEVE rodar isolado — **nunca** no working dir principal compartilhado. Outra sessão/aba pode estar escrevendo lá ao mesmo tempo e vocês se atropelam **sem nenhum hook barrar**: os guards só bloqueiam verbos git de *sync* (`stash/pull/merge/rebase/checkout/switch/reset`) numa árvore suja — eles **não** interceptam `Write`/`Edit`/`git add`/`git commit`. Um `git add -A` de um agente engole o trabalho não-commitado de outra sessão para dentro do seu PR.

- **Tarefa única autônoma** → workflow `agent-task` (já roda o executor com `isolation:'worktree'`).
- **Workflow custom** → todo `agent(...)` que **implementa/commita** leva `isolation:'worktree'`. Planejamento/revisão são read-only e não isolam.
- **Cadeia de issues dependentes** (milestone; `Depende de: #N`) → isole o **pipeline inteiro** numa worktree dedicada (`git worktree add worktrees/<nome> origin/master`) e rode a série lá. Per-agente-worktree quebraria a cadeia.
- **Stage sempre por arquivo específico** (`git add <arquivo>`), **nunca `git add -A`** — mesmo isolado, é a segunda barreira contra engolir trabalho alheio.
- **Antes de qualquer impl workflow no dir principal:** `prismanage agent check list` + `git status` limpo. Árvore suja com trabalho de outro contexto = **PARE**.

## Personas & versão dos agents

Cada papel tem uma **persona nomeada** (`agents.personas` no config) — refira-se por **Nome Sobrenome (Função)**, resolvendo em runtime com `prismanage agent check persona <role>`. Os agents carregam `prismanage_version`/`agent_revision` no frontmatter (invisível à IA); `prismanage setup run claude` compara instalado × template e **avisa quais agents estão desatualizados** (rode com `--overwrite` para atualizar). Roster completo, modos (leve × contas reais) e checklist de provisão: doc `personas-e-versionamento.md` do prismanage.

## Modelo de providers

O prismanage opera atualmente em **Modo A** (1 provider por sessão). Toda a sessão usa o `defaultProvider` configurado em `.prismanage/config.json`, independentemente do que cada `persona.provider` declare.

### O que `persona.provider` faz hoje

**Nada — é ignorado.** Se você configurar `agents.personas.implementor.provider = "anthropic"` mas o `defaultProvider` for `"zai"`, a sessão do implementador usará `zai` mesmo assim. O comando `prismanage agent check providers` emite um warning quando detecta essa divergência:

```
personas.implementor.provider="anthropic" é ignorado no Modo A
(a sessão usa "zai"); efeito só na Fase 2 (router).
```

### Por que existe `persona.provider` no schema?

É um campo de **preparação para a Fase 2** — um router/proxy multi-provider que roteia chamadas por modelo, permitindo que cada papel use um provider diferente na mesma sessão. Enquanto a Fase 2 não é implementada, o campo permanece no schema como placeholder documentado.

### Roadmap: Fase 2 (router/proxy multi-provider)

A Fase 2 introduzirá uma camada de routing entre o runtime e os providers, permitindo:

- **Roteamento por modelo**: `implementor` usa Anthropic, `pr-reviewer` usa Z.AI, `orquestrador` usa o default — tudo na mesma sessão
- **Fallback automático**: se um provider falhar, o router tenta o próximo da lista
- **Balanceamento de custo/capacidade**: modelos mais baratos para tarefas simples, mais capazes para revisão crítica

Não há timeline definida para a Fase 2. Quando implementada, `persona.provider` deixará de ser ignorado e passará a controlar o roteamento.

### Configuração atual (Modo A)

```json
// .prismanage/config.json
{
  "providers": {
    "default": "zai",
    "zai": { "apiKeyEnv": "ZAI_API_KEY" },
    "anthropic": { "apiKeyEnv": "ANTHROPIC_API_KEY" }
  },
  "agents": {
    "personas": {
      "implementor": { "provider": "anthropic" }  // ← IGNORADO no Modo A
    }
  }
}
```

A sessão inteira usará `zai` (o `defaultProvider`). O `persona.provider: "anthropic"` só terá efeito quando a Fase 2 for implementada.

### Migrando para Fase 2 (quando disponível)

Quando o router/proxy for implementado:

1. `persona.provider` passará a ser respeitado automaticamente
2. O warning do `agent check providers` desaparecerá para providers válidos
3. Nenhum comando de migração será necessário — a configuração atual já está preparada

Até lá, ignore `persona.provider` nas personas. Configure apenas `providers.default` para escolher o provider da sessão.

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

# Issue de playbook multi-linha em milestone, com dependência sequencial
# (--body-file lê o corpo de arquivo; --milestone aceita número OU substring do
#  título; --depends-on emite a linha canônica "Depende de: #N" que a fila lê)
prismanage github make issue --title "Título" \
  --body-file ./playbook.md --milestone 9 --depends-on "#623"

# Dry-run antes de criar (valida corpo, milestone e dependências sem chamar o gh)
prismanage github make issue --title "Título" --body-file ./pb.md --dry-run
```

> **NÃO** use `gh issue create` para anexar milestone (o `gh` exige o título
> exato e recusa o número). O `make issue --milestone <n|texto>` resolve e anexa
> via REST por número. Para corpos ricos, `--body-file` (não `--body` inline).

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
WORKDIR="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
git -C "$WORKDIR" checkout master
git -C "$WORKDIR" pull --rebase origin master
git -C "$WORKDIR" checkout -b refactor/issue-<N>
```

### Commit

Formato Conventional Commits:

```
tipo(escopo): descrição breve no imperativo
```

Tipos: `feat`, `fix`, `refactor`, `docs`, `chore`, `test`, `style`, `perf`

```bash
WORKDIR="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
git -C "$WORKDIR" commit -m "refactor(github): descrição breve"
```

### Stage de arquivos

Nunca use `git add -A` ou `git add .` — sempre adicione arquivos específicos:

```bash
WORKDIR="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
git -C "$WORKDIR" add <arquivo1> <arquivo2>
```

### PR

```bash
gh pr create \
  --repo matheusmaiberg/prismanage.ai \
  --title "feat(escopo): título" \
  --body "Closes #<N>" \
  --base master \
  --head <branch> \
  --milestone <N> \
  --assignee matheusmaiberg
```

O `<N>` do milestone é o **ativo**, nunca um número fixo. Na prática, prefira
`prismanage github sync pr`, que aplica o milestone ativo automaticamente.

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
WORKDIR="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
cat "$WORKDIR/.milestone-active.json"
```

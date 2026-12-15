# senescal CLI

CLI de gerenciamento de projetos — roteador de comandos por domínio (`senescal`).

## Instalação

```bash
# Via npm link (global) — expõe o comando `senescal`
cd packages/cli && npm link

# Ou rodar diretamente, sem instalar
node senescal/bin/senescal.mjs <domain> <action> <subcommand>
```

## Arquitetura — roteamento por filesystem (3 níveis)

Todo comando é `senescal <domain> <action> <subcommand>`, mapeado direto para
`scripts/src/<domain>/<action>/<subcommand>.mjs`. **O arquivo existir É o
registro** — não há registro nem import manual.

```
scripts/src/
├── _engine/      # roteamento: discover, runner, orchestrator, list, status
├── _templates/   # contrato de cada action (check / make / run / sync)
├── <domain>/
│   ├── check/    # validações read-only (severity ok | warn | error)
│   ├── make/     # geração de artefatos
│   ├── run/      # efeitos colaterais / pipelines
│   └── sync/     # operações de git / GitHub
├── lib/          # helpers compartilhados
└── factories/    # lógica pura (dados → conteúdo, sem I/O)
```

Actions válidas: `check`, `make`, `run`, `sync`, `list`, `create`, `guard`.

## Uso

```bash
# Descobrir comandos
senescal list                      # lista todos os plugins (alias: --list)
senescal list github               # filtra por domain
senescal list --names              # só domain/action/subcommand, um por linha (roteador)

# Estado e orquestração
senescal status                    # git + contagem de plugins por domain
senescal check <domain>            # roda todos os check/ de um domain

# Exemplos reais
senescal github check context --json
senescal github sync start "feat: minha feature"
senescal github sync pr "feat: minha feature"
senescal content check frontmatter
senescal build run full
```

> Em automação/IA, use `--json` nos comandos que o suportam (ex.: `status`,
> `check`) — saída estruturada, sem ruído ANSI. O `list` é a exceção: não tem
> `--json`; seu formato compacto (`senescal list` ou `--names`) já sai sem
> ANSI quando a saída não é um TTY, e é o formato pensado para IA consumir.

## Configuração

O CLI lê `scripts/manage.config.json` (locales, bloco `git`, bloco `agents`, …).

## Variáveis de ambiente

Copie `scripts/.env.example` para `scripts/.env` e preencha os tokens:

| Variável | Descrição |
|----------|-----------|
| `COOLIFY_API_TOKEN` | Token da instância Coolify |
| `CF_GLOBAL_API_TOKEN` | Cloudflare Global API Token |
| `CF_API_TOKEN` | Cloudflare Scoped API Token (Pages) |
| `GITHUB_DISPATCH_TOKEN` | PAT para repository_dispatch |
| `DEEPL_API_KEY` | DeepL API (tradução) |
| `GOOGLE_PLACES_API_KEY` | Google Places API (fotos) |

## Hooks

Os hooks de git em `senescal/hooks/` (`pre-commit`, `pre-push`, `post-commit`)
chamam o `senescal` para validações automáticas. Veja cada arquivo para o
detalhe do que roda em cada gatilho.

Ative-os uma vez por clone com `senescal setup run hooks` (seta
`core.hooksPath=senescal/hooks` → branch-protection + pre-push). As guardas
anti-colisão entre sessões do Claude Code ficam em `.claude/settings.json`
(hooks `SessionStart`/`PreToolUse`/`PostToolUse`); cheque o risco manualmente
com `senescal agent check session --json`.

> ⚠️ Esses hooks do Claude Code invocam o comando `senescal` via PATH
> (`spawnSync` + `shell:true`) — não um caminho vendorizado dentro do projeto.
> Se o CLI não estiver instalado globalmente na máquina (`npm install -g
> senescal` ou, a partir do monorepo, `cd packages/cli && npm link`), os
> hooks carregam normalmente mas rodam mudos (fail-open) — sem nenhum aviso
> visível. Rode `senescal setup check cli` para diagnosticar.

## Integração Claude Code (subagentes, command, skills, workflows)

O pacote do CLI (`bin`/`src`/`hooks`) **não** carrega os recursos do Claude Code
— eles vivem em `.claude/`. Para provisionar o subconjunto portável num projeto:

```bash
senescal setup run claude [--dry-run] [--preserve-existing]
```

Copia de `templates/claude/` para o `.claude/` do projeto, substituindo os
placeholders a partir do `manage.config.json` (`{{REPO}}`, `{{OWNER}}`,
`{{REPO_NAME}}`). `WORKDIR` não é mais um desses placeholders: os docs/
workflows copiados resolvem a raiz do worktree principal em RUNTIME (`git
worktree list --porcelain`) — um path absoluto baked ficaria preso à
máquina/worktree que rodou este comando (ver issue #69):

- **agents/**: `senescal-orchestrator`, `github-implementor`, `pr-reviewer`
- **commands/**: `senescal` (slash command)
- **skills/**: `senescal`, `senescal-guard`, `senescal-orchestrator`
- **workflows/**: `senescal-task`, `agent-task`, `review-open-prs`, `implement-milestone-issues`
- **hooks/**: `session-guard` + `session-rehydrate` (SessionStart), `pretool-guard`
  + `pretool-senescal-lock` (PreToolUse), `posttool-clear-hint` (PostToolUse) —
  merge no `settings.json`

Sobrescreve o que já existe por padrão (força real); `--preserve-existing` pula
os arquivos já presentes e lista os desatualizados. Agentes específicos de
projeto (ex.: revisores de conteúdo) **não** são portáveis e ficam de fora.

Pré-requisito: o comando `senescal` precisa resolver no PATH da máquina (veja
o aviso acima) — confirme com `senescal setup check cli`.

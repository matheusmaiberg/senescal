# Manage CLI

CLI de gerenciamento do projeto `vemprailhadomel.com.br`.

## Instalação

```bash
# Via npm link (global)
cd scripts && npm link

# Ou rodar diretamente
node scripts/bin/manage.mjs <comando> [subcomando]
```

## Uso

```bash
# Ver todos os comandos
manage --help

# Build completo
manage build full

# GitHub workflow
manage github start "feat: minha feature"
manage github pr "feat: minha feature"
manage github done "feat: minha feature"

# Projeto local
manage project dev
manage project build
manage project lint

# CMS
manage cms seed
manage cms sync

# Dados
manage data fetch
manage data translate
manage data photos

# Deploy
manage deploy frontend
manage deploy cms
```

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

## Arquitetura

```
scripts/src/
├── commands/     # Orquestradores (CLI → ação)
├── factories/    # Lógica pura (dados → conteúdo)
├── services/     # APIs externas (GitHub, Cloudflare, Coolify)
├── utils/        # Exec, git, logger, paths, env
└── config/       # Configurações centralizadas
```

**Regra das Factories**: funções puras, sem I/O. Recebem dados, retornam conteúdo.

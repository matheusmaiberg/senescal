# Multi-provider (Claude Code) — Fase 1

Suporte **altamente desacoplado** a múltiplos providers de LLM compatíveis com a
API Anthropic Messages, consumidos pelo Claude Code via `ANTHROPIC_BASE_URL` +
`ANTHROPIC_AUTH_TOKEN`. Novo provider = **uma entrada no registry** (+ override
opcional no config) — **zero `if (provider === 'x')`** nos consumers.

> O prismanage **não faz chamadas LLM** (só GitHub/Coolify/PocketBase/IndexNow).
> O roteamento é expresso em **tempo de geração de settings** e em resolvers
> **read-only** (`agent check`) — não há novo call-site de SDK.

## Arquitetura (3 camadas)

| Camada | Arquivo | Papel |
|---|---|---|
| **0 — Dados** | `src/lib/providers.mjs` | `PROVIDERS` (frozen). Só dados: `protocol`, `baseUrl`, `apiKeyEnv` (NOME da env var), `models`. Sem segredos. |
| **0 — Dados** | `src/github/lib/actors.mjs` | `ACTORS` papel→alias (`implementor→sonnet`, `pr-reviewer→opus`, …). |
| **3 — Lógica (pura)** | `src/lib/models.mjs` | `resolveRoleModel(role, {config, env})`, `resolveSessionEnv(providerId, {config, env})`. Recebe `env` por parâmetro (hermético/testável); resolve a chave **em memória** e **nunca persiste**. |
| **2 — I/O controlado** | `src/lib/provider-probe.mjs` | Probe de conectividade por provider. Factory por `protocol` (ports & adapters): adapter default = `'anthropic'` (compat com todos os bundled). Recebe apiKey por parametro (hermetico). NUNCA loga a apiKey. |
| **I/O** | `src/agent/check/providers.mjs` | Inspeção read-only do mapeamento papel→provider→modelo. Flag `--ping` dispara probe. |
| **I/O** | `src/setup/run/providers.mjs` | Gera `.claude/providers/active.json` (no-secret) + merge de `env` em `settings.json` (sem token). |
| **I/O** | `src/setup/run/claude.mjs` | Mescla o `env` do provider ativo quando `defaultProvider !== 'anthropic'`. |

## Registry canônico (`PROVIDERS`)

| `id` | `baseUrl` | `apiKeyEnv` | `contextWindow` | `models` (opus/sonnet/haiku/default) |
|---|---|---|---|---|
| `anthropic` | `null` (oficial) | `ANTHROPIC_API_KEY` | `null` (CC decide, 1M) | `null` (alias Claude nativo) |
| `kimi-code` | `https://api.kimi.com/coding` | `KIMI_API_KEY` | `256000` | `kimi-for-coding` (todos) |
| `zai` | `https://api.z.ai/api/anthropic` | `ZAI_API_KEY` | `200000` | `glm-5.2` / `glm-4.7` / `glm-4.5-flash` / `glm-5.2` |

`apiKeyEnv` é **sempre o nome** da env var (ex.: `ZAI_API_KEY`), **nunca** o valor.

`contextWindow` (opcional, em tokens) é a janela do **modelo `default`** da sessão. Quando
declarada, o resolver emite `CLAUDE_CODE_AUTO_COMPACT_WINDOW` para o auto-compact do Claude
Code respeitar a janela real do provider. `null` = deixa o Claude Code decidir (ex.: Anthropic
oficial, com auto-upgrade p/ 1M). Nota: o Claude Code **capa** esse valor na janela que ele
assume p/ um ID desconhecido (200K) — então declarar `256000` (Kimi) documenta o real mas o
efetivo continua 200K até haver um gateway/router que anuncie a janela. Overridável via
`agents.providers.<id>.contextWindow`.

## Config (`agents.*` — tudo opcional, backward-compat = anthropic)

```jsonc
{
  "agents": {
    "defaultProvider": "anthropic",   // provider da sessão (default: 'anthropic')
    "providers": {                    // merge sobre o registry (adiciona/sobrescreve)
      "zai": { "models": { "haiku": "glm-4.5-air" } },
      "meu": { "baseUrl": "https://x", "apiKeyEnv": "MEU_KEY", "models": { "default": "m1" } }
    },
    "personas": {
      "implementor": { "provider": "zai", "model": "glm-4.7" }  // override por papel
    }
  }
}
```

- `defaultProvider`: provider ativo da **sessão** (um por vez — Modo A).
- `providers.<id>`: merge raso sobre o registry; `models` faz merge raso (troque um tier sem redeclarar todos).
- `personas.<role>.provider`: força o provider **daquele papel**.
- `personas.<role>.model`: model ID explícito — **bypassa** o mapeamento por alias/tier.

## Modo A — um provider por sessão, modelos distintos por subagente

O Claude Code usa **uma** `ANTHROPIC_BASE_URL` por processo ⇒ a mesma sessão
fala com **um** provider; o que varia por subagente é o **modelo**, via
`ANTHROPIC_DEFAULT_OPUS/SONNET/HAIKU_MODEL`. Por isso
`CLAUDE_CODE_SUBAGENT_MODEL=inherit` (não fixar um modelo, senão sobrescreve o
`model:` do frontmatter de cada subagente).

### Ativar um provider

```bash
# 1) inspecionar (read-only): providers + papel→provider→modelo (mostra key presente, sem o valor)
prismanage agent check providers

# 1b) inspecionar + probe de conectividade (--ping): HEAD/GET na baseUrl de cada provider,
#     valida auth e extrai rate-limit headers. Timeout 5s por provider.
#     Nao ecoa a apiKey em mensagens/erros.
prismanage agent check providers --ping

# 2) gerar settings (modo A) — escreve .claude/providers/active.json e mescla env em settings.json
prismanage setup run providers --provider zai        # ou --provider kimi-code
prismanage setup run providers --provider zai --dry-run

# 3) exportar o token NO SHELL (nunca entra no settings.json — segredo)
export ANTHROPIC_AUTH_TOKEN="$ZAI_API_KEY"
export ANTHROPIC_API_KEY="$ZAI_API_KEY"
```

`setup run claude` também mescla o `env` do provider ativo automaticamente
quando `defaultProvider !== 'anthropic'` (one-shot com o resto do `.claude/`).

### O que é escrito (nenhum segredo versionado)

- `.claude/providers/active.json` — `{ provider, protocol, baseUrl, apiKeyEnv, contextWindow, models, prismanage_version, generated_at }`.
- `.claude/settings.json` → `env`: `ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL`,
  `ANTHROPIC_DEFAULT_*_MODEL`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (quando o provider
  declara `contextWindow`), `CLAUDE_CODE_SUBAGENT_MODEL=inherit`.
  **`ANTHROPIC_AUTH_TOKEN`/`ANTHROPIC_API_KEY` nunca** entram aqui.

Idempotente: merge raso em `env` (só adiciona chaves ausentes); `--overwrite`
força. `--dry-run` reporta sem escrever.

## Segredos

Espelha a convenção de `tokenEnv` (personas): só o **nome** da env var é
guardado; o **valor** é resolvido em memória (`env[apiKeyEnv]`) e jamais
persistido em arquivo versionado.

## Env hierárquico

O CLI carrega variáveis de ambiente de três fontes, com precedência fixa:

1. **`process.env`** — shell/CI/IDE exportada explicitamente (sempre vence).
2. **`~/.prismanage/.env`** — env global do prismanage, compartilhado entre projetos.
3. **`.env do projeto`** — fallback final (`<PRISMANAGE_ROOT>/.env`).

A ordem intencional é **shell > global > projeto**: uma chave exportada no shell
sobrescreve qualquer `.env`, e o `.env` global do prismanage sobrescreve o `.env`
do projeto. Isso permite manter tokens de LLM providers (ex.: `ZAI_API_KEY`,
`KIMI_API_KEY`) num único lugar (`~/.prismanage/.env`) e usá-los em qualquer
repositório sem duplicar segredos.

### Onde colocar cada chave

| Tipo de variável | Local recomendado |
|---|---|
| Tokens de providers de IA usados pelo Claude Code (`ZAI_API_KEY`, `KIMI_API_KEY`, `ANTHROPIC_API_KEY`, …) | `~/.prismanage/.env` |
| Variáveis específicas de um projeto (`DATABASE_URL`, `CLOUDFLARE_API_TOKEN`, etc.) | `.env do projeto` |
| Override pontual / CI / secrets do IDE | `process.env` (shell) |

### Descoberta do `.env` global

O CLI procura o `.env` global nesta ordem:

1. `$PRISMANAGE_CLI_ROOT/.env` — override explícito (útil em dev ou testes).
2. `~/.prismanage/.env` — local canônico.
3. `<PACKAGE_ROOT>/.env` — fallback de desenvolvimento (não confiável quando o
   CLI é instalado globalmente; use apenas para testes locais).

### Rastreamento de origem

Comandos como `prismanage agent check providers` e `prismanage setup check env`
mostram de onde cada variável veio (ex.: `key=presente (.env global do prismanage)`),
sem expor o valor. O rastreamento vive em `src/lib/env-loader.mjs`.

## Fase 2 (futuro, sem rewrite)

Multi-provider **real por subagente** (cada subagente num provider distinto na
mesma sessão) exige um **router local** que re-mapeia `ANTHROPIC_BASE_URL` por
request. Um `setup run router` futuro emitirá `~/.claude-code-router/config.json`
a partir do **mesmo** `lib/models.mjs` — a Fase 1 já entrega o resolver;
nenhuma reescrita dos consumers será necessária.


## Semântica de merge do `settings.json` (e troca de provider)

As chaves de `env` que o prismanage gerencia (`ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL`,
`ANTHROPIC_DEFAULT_*_MODEL`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `CLAUDE_CODE_SUBAGENT_MODEL`)
são **sempre refrescadas** a cada `setup run providers`/`setup run claude` — trocar de provider
atualiza o `baseUrl` e **remove** as chaves que o novo provider não emite (ex.: voltar para
`anthropic` apaga `ANTHROPIC_BASE_URL` e `CLAUDE_CODE_AUTO_COMPACT_WINDOW`). Chaves do usuário (fora das gerenciadas) nunca são tocadas.
Segredos (`ANTHROPIC_AUTH_TOKEN`/`ANTHROPIC_API_KEY`) **nunca** entram no `settings.json`.
A semântica vive em `lib/provider-env.mjs` (fonte única, consumida pelos dois plugins) e
está coberta por `test/setup-run-providers.test.mjs`.

## Gate do Modo A (`persona.provider`/`persona.model`)

No Modo A a sessão usa **sempre** `agents.defaultProvider`. `personas.<role>.provider` é um
*pedido* (honrado só na Fase 2/router) — `agent check providers` sinaliza com `⚠ override
ignorado` quando difere do default. `personas.<role>.model` **é** honrado — e, desde
`model-pin` (milestone), fisicamente **estampado** no frontmatter do agent `.md` instalado
por `setup run claude` (`model: <valor>` logo após `color:`), fazendo o subagente Claude Code
de fato carregar com esse model ID (via `ANTHROPIC_DEFAULT_*_MODEL` + `CLAUDE_CODE_SUBAGENT_MODEL=inherit`,
que resolve o alias do frontmatter em vez de forçar um valor único de sessão). Sem essa config,
nenhuma linha `model:` existe (comportamento idêntico ao de hoje: todo subagente herda o
modelo da sessão). Papel sem alias em `ACTORS` e sem `model` explícito resolve para
`model: null` (não inventa o `default`).

### Estampagem física (setup run claude)

`setup run claude` casa `.claude/agents/<claudeAgent>.md` → papel (mesmo mecanismo de
`color`, AP-002 de `agent-pipeline/f1`) e, quando `agents.personas.<role>.model` está
definido, insere `model: <valor>` no frontmatter. Reporta divergência instalado × config
mesmo sem `--overwrite` (mesmo padrão do relatório de `color`/versão). Sem `--overwrite`,
nada é escrito — só reportado.

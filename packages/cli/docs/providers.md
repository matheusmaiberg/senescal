# Multi-provider (Claude Code) — estado atual (CCR)

> O senescal **não faz chamadas LLM** nem roteia providers. O roteamento
> multi-provider é **externo** — o Claude Code Router (CCR), que escuta em
> `http://127.0.0.1:3456` e recebe o tráfego via `ANTHROPIC_BASE_URL` do
> processo do Claude Code. O senescal só **detecta** (best-effort, read-only)
> qual rótulo de provider descreve o ambiente da sessão e **avisa** quando o
> `settings.json` está sem os remapeamentos de modelo que um upstream
> não-Anthropic exige. Não há comando do senescal que configure providers.

> **Histórico (removido):** existiu um domínio de providers próprio —
> registry bundled (`anthropic`/`kimi-code`/`zai`), resolver papel→modelo,
> geração de `settings.json` e probe de conectividade — até o commit
> `c84541d` (2026-08-06, "remove sistema de providers (substituído pelo
> CCR)"). Os arquivos `src/lib/providers.mjs`, `src/lib/models.mjs`,
> `src/lib/provider-env.mjs`, `src/lib/provider-probe.mjs`,
> `src/agent/check/providers.mjs` e `src/setup/run/providers.mjs` foram
> deletados nesse commit; o que segue descreve **só o comportamento vigente**.

## Arquitetura atual

| Peça | Arquivo | Papel |
|---|---|---|
| Detecção de provider da sessão | `src/agent/lib/session-registry.mjs:42-50` | `detectProvider(env)` — ver regras abaixo. |
| Registro da sessão | `src/agent/sync/session.mjs:96-99` | Grava o rótulo detectado (ou o de `--provider`, se passado) em `.senescal/sessions.json`; é só identidade de sessão, não roteia nada. |
| Aviso de env de provider | `src/lib/tokens.mjs:112` (`checkSettingsProviderEnv`), chamado por `src/setup/check/tokens.mjs:32` | Se há `ANTHROPIC_BASE_URL` (settings ou env) sem `ANTHROPIC_DEFAULT_SONNET_MODEL` no `env` do `.claude/settings.json`, reporta o provider detectado (`ccr`/`custom`/`custom (<hostname>)`/`qwen`/`openai`/`gemini`) e o fix manual (`tokens.mjs:147-165`). |
| Personas (fonte) | `src/lib/agents-registry.mjs:95-114` | `.senescal/agents.json` é a fonte primária; `agents.personas` em `.senescal/config.json` é fallback legado com warning de depreciação (1×/processo). |
| Papel → modelo (rótulo) | `src/lib/roles.mjs:39-95`, `src/github/lib/actors.mjs:42-49` | `ACTORS` é projeção de `RoleSpec.model`; **todos os papéis em `ACTORS` têm `model: null`** — nenhum papel pina modelo, todos herdam o da sessão (`actors.mjs:4-8`). `quality-gate` nem entra em `ACTORS`: seu `RoleSpec` não declara a chave `model` (`roles.mjs:75-80` — ausente ≠ `null`). |
| Hierarquia de env | `src/lib/env-loader.mjs:75-121` | `process.env` > `~/.senescal/.env` > `.env` do projeto, com origem rastreada por chave. |

## Como o provider é resolvido hoje

Não há registry nem config do senescal envolvido. A cadeia é:

1. **Fora do senescal:** o CCR (ou um endpoint customizado) sobe escutando
   em `127.0.0.1:3456`; o upstream de cada request é decisão do CCR.
2. **`ANTHROPIC_BASE_URL`** no ambiente/processo do Claude Code aponta para
   o CCR (`http://127.0.0.1:3456/v1`), para outro host customizado, ou não
   existe (endpoint Anthropic oficial). A detecção é por **substring**
   (`3456`/`ccr` em qualquer parte da URL), então a forma exata do path não importa.
3. **Detecção (só rótulo):** `detectProvider` (`session-registry.mjs:42-50`)
   classifica o ambiente atual como:
   - `'ccr'` — `ANTHROPIC_BASE_URL` contém `3456` ou `ccr`;
   - `'custom'` — `ANTHROPIC_BASE_URL` presente com outro host;
   - `'anthropic'` — sem base URL, mas alguma env `ANTHROPIC_*` presente;
   - `'unknown'` — nenhuma das anteriores.

## Config (`agents.*`): o que é lido e o que é inerte

- **`agents.defaultProvider` e `agents.providers.*` — inertes.** Nenhum
  código em `src/` lê essas chaves (o loader `lib/manage-config.mjs:118-219`
  carrega o JSON genericamente, sem schema nem warning para chaves
  desconhecidas; os descritores de `lib/schema.mjs:50-89` não declaram
  `defaultProvider`/`providers`). Se existirem num config antigo, são
  **silenciosamente ignoradas** — não migram, não avisam, não têm efeito.
  Podem ser removidas do config sem mudança de comportamento.
- **`agents.personas.<role>.provider` / `.model`** — também sem leitor hoje
  (ver § Gate do Modo A).
- **O que é lido:** `agents.personas` (fallback legado, ver tabela acima),
  `agents.roles.<role>.model` (override do rótulo de `RoleSpec`, `roles.mjs:138-157`
  — rótulo de exibição em `ACTORS`, **não** pin de modelo do subagente) e o
  campo distinto **`preferred_provider`** da persona, usado só como hint de
  round-robin na atribuição de persona à sessão (`session-registry.mjs:130,357`).

## Modo A — um provider por sessão, modelos distintos por subagente

A restrição física continua: o Claude Code usa **uma** `ANTHROPIC_BASE_URL`
por processo ⇒ a sessão fala com **um** endpoint (o CCR, quando configurado);
o que varia por subagente é o **modelo**, via
`ANTHROPIC_DEFAULT_OPUS/SONNET/HAIKU_MODEL` no `env` do `settings.json`.
Por isso `CLAUDE_CODE_SUBAGENT_MODEL=inherit` (não fixar um modelo, senão
sobrescreve o `model:` do frontmatter de cada subagente) — é o estado
declarado nas personas instaladas (ex.: `templates/claude/personas/senescal-orchestrator.md:50`).

### Ativar um provider

Não existe comando do senescal para isso. O procedimento vigente é manual,
fora do CLI:

```bash
# 1) Suba/configure o CCR (externo) ou escolha o endpoint, e aponte o
#    Claude Code para ele no ambiente da sessão:
export ANTHROPIC_BASE_URL="http://127.0.0.1:3456/v1"
export ANTHROPIC_AUTH_TOKEN="<token do upstream/CCR>"   # nunca em arquivo versionado
```

2. Se o upstream não serve os IDs de modelo nativos do Claude, adicione os
   remapeamentos ao bloco `env` do **`.claude/settings.json`** manualmente
   (`ANTHROPIC_DEFAULT_SONNET_MODEL` e, conforme o caso, `..._OPUS_MODEL` /
   `..._HAIKU_MODEL`). É exatamente a pendência que
   `senescal setup check tokens` reporta quando ausente (`tokens.mjs:161-165`).
3. Verifique com `senescal setup check tokens` (inclui o check
   `settings:provider-env`). O registro de sessão (`agent sync session`)
   mostra o rótulo detectado (`ccr`/`custom`/`anthropic`/`unknown`).

### O que é escrito (nenhum segredo versionado)

**Nada, pelo senescal, em matéria de provider.** Nenhum plugin escreve
`ANTHROPIC_*` em `.claude/settings.json` hoje (o template instalado,
`templates/claude/settings.snippet.json`, contém só `hooks`), e não existe
mais `.claude/providers/active.json`. O `env` de provider no `settings.json`
é mantido pelo usuário/CCR. Segredos (`ANTHROPIC_AUTH_TOKEN`/`ANTHROPIC_API_KEY`)
**nunca** devem entrar em arquivo versionado — vivem no ambiente (ver § Segredos).

## Segredos

O valor de qualquer token (do upstream/CCR ou de outro serviço) fica só no
**ambiente** — shell, `~/.senescal/.env` ou `.env` do projeto (ver § Env
hierárquico) — e jamais é persistido em arquivo versionado pelo senescal.
Não há mais registry declarando `apiKeyEnv`; a convenção vigente é apenas
essa: nome/valor de env var, nunca em config.

## Env hierárquico

O CLI carrega variáveis de ambiente de três fontes, com precedência fixa:

1. **`process.env`** — shell/CI/IDE exportada explicitamente (sempre vence).
2. **`~/.senescal/.env`** — env global do senescal, compartilhado entre projetos.
3. **`.env do projeto`** — fallback final (`<SENESCAL_ROOT>/.env`).

A ordem intencional é **shell > global > projeto**: uma chave exportada no shell
sobrescreve qualquer `.env`, e o `.env` global do senescal sobrescreve o `.env`
do projeto. Isso permite manter tokens (ex.: o token do upstream/CCR consumido
pelo Claude Code) num único lugar (`~/.senescal/.env`) e usá-los em qualquer
repositório sem duplicar segredos.

### Onde colocar cada chave

| Tipo de variável | Local recomendado |
|---|---|
| Tokens do upstream/CCR consumidos pelo Claude Code (`ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, …) | `~/.senescal/.env` |
| Variáveis específicas de um projeto (`DATABASE_URL`, `CLOUDFLARE_API_TOKEN`, etc.) | `.env do projeto` |
| Override pontual / CI / secrets do IDE | `process.env` (shell) |

### Descoberta do `.env` global

O CLI procura o `.env` global nesta ordem (`env-loader.mjs:42-55`):

1. `$SENESCAL_CLI_ROOT/.env` — override explícito (útil em dev ou testes).
2. `~/.senescal/.env` — local canônico.
3. `<PACKAGE_ROOT>/.env` — fallback de desenvolvimento (não confiável quando o
   CLI é instalado globalmente; use apenas para testes locais).

### Rastreamento de origem

`senescal setup check env` mostra a origem (`shell/env`, `.env global do
senescal`, `.env do projeto`) **das variáveis que ele espera** — hoje só as
de infra (`CLOUDFLARE_API_TOKEN`, `COOLIFY_API_TOKEN`, `PB_URL`,
`DATABASE_URL`, etc.: `src/setup/check/env.mjs:15-22,80-89`) — sem expor
valores. O mecanismo genérico (`describeEnvKey`/`formatEnvSource`) vive em
`src/lib/env-loader.mjs:150-177`. Chaves de provider **não** estão na lista
esperada desse comando; para o diagnóstico de provider (base URL × modelos
no `settings.json`) use `senescal setup check tokens`
(`checkSettingsProviderEnv`, `tokens.mjs:112`).

## Fase 2 (router por subagente) — entregue pelo CCR, não pelo senescal

A visão original de "multi-provider real por subagente" era um router local
remaneando `ANTHROPIC_BASE_URL` por request. Isso foi entregue **pelo CCR
(externo)**, não por um comando do senescal: com o CCR no caminho, a troca
de upstream por request/modelo acontece dentro do router, e o senescal não
precisa (nem tem) um `setup run router`. O que o senescal manteve dessa
frente é só a detecção de rótulo da sessão (§ Como o provider é resolvido).

## `settings.json`: quem escreve o `env` de provider hoje

A semântica de merge gerenciada pelo senescal (`MANAGED_ENV_KEYS` em
`lib/provider-env.mjs`, consumida pelos antigos plugins de providers) **não
existe mais** — foi removida em `c84541d` junto com o domínio de providers.
Hoje:

- `senescal setup run claude` instala o template de settings
  (`templates/claude/settings.snippet.json`, só `hooks`) e **não** mescla
  nenhuma chave `ANTHROPIC_*`/`CLAUDE_CODE_*` de provider;
- as chaves de `env` de provider que existirem no `.claude/settings.json`
  do projeto são do usuário/CCR — o senescal não as cria, não as refresca e
  não as remove (o único consumidor é o check read-only de
  `tokens.mjs:112-172`, que só reporta ausência de
  `ANTHROPIC_DEFAULT_SONNET_MODEL` quando há base URL não-Anthropic);
- trocar de upstream = trocar o `ANTHROPIC_BASE_URL`/config do CCR e os
  remapeamentos de modelo **manualmente** no `settings.json`.

## Gate do Modo A (`persona.provider`/`persona.model`)

Os dois campos são hoje **inertes — sem leitor e sem warning**:

- **`persona.provider`**: nenhum código em `src/` lê `personas.<role>.provider`
  (o descritor `Persona` em `lib/schema.mjs:52-59` nem declara o campo), e
  **não existe** nenhum aviso de "override ignorado" — esse warning vivia no
  antigo `agent/check/providers.mjs`, removido em `c84541d`. O upstream da
  sessão é o que estiver em `ANTHROPIC_BASE_URL` (CCR/custom/oficial), não
  `agents.defaultProvider` (também inerte) nem o `provider` da persona.
  O campo **distinto** `preferred_provider` é lido, mas só como hint de
  round-robin do registro de sessões (`session-registry.mjs:130,357`):
  prioriza a atribuição de persona cujo hint casa com o provider detectado;
  não roteia requests nem muda o upstream da sessão.
- **`persona.model`**: não é mais estampado em lugar nenhum (ver §
  Estampagem física). O modelo de cada papel hoje é **herdado da sessão**:
  **todos os papéis em `ACTORS` têm `RoleSpec.model` = `null`**
  (`roles.mjs:39-95`) e `ACTORS` é só o rótulo dessa projeção
  (`actors.mjs:4-8,42-49`); um `agents.roles.<role>.model` no config muda o
  rótulo exibido, não pina o modelo do subagente. `quality-gate` nem entra
  em `ACTORS`: seu `RoleSpec` não declara a chave `model` (`roles.mjs:75-80`
  — ausente ≠ `null`); papéis fora de `ACTORS` continuam fora do mapa.

### Estampagem física (setup run claude)

**Não acontece mais.** Até `c84541d`, o `setup run claude` estampava
`agents.personas.<role>.model` no frontmatter do agent instalado
(`model: <valor>` após `color:`), via `modelPinFor`/`applyModelLine` em
`setup/run/claude.mjs` + `setup/lib/personas-renderer.mjs`, e reportava
drift instalado × config. O commit de remoção do domínio de providers
apagou esse mecanismo junto (o renderer hoje só serializa os campos já
presentes no frontmatter do template da persona —
`personas-renderer.mjs:45-65` — e o parâmetro `_cfg` em `:112` é morto; o
JSDoc em `:107` que ainda menciona "model pin" é comentário stale). O
`setup run claude` reporta hoje apenas drift de `color:`/versão do
frontmatter. Se um template de persona declarar `model:` no seu próprio
frontmatter, ele é serializado como qualquer outro campo — nenhum template
atual o faz.

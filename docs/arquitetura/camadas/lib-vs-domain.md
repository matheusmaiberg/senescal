# lib vs domínio

> **Pergunta canônica:** "Quando algo é `src/lib/` (biblioteca compartilhada) vs
> quando é um domínio (`src/github/`, `src/agent/`, etc.)?"
>
> **Replicação:** as seções marcadas `[MOLDE]` servem para qualquer repo que
> adote a convenção de domínios. As `[ESPECÍFICO]` descrevem o prismanage e
> devem ser reescritas por outros repos com seus próprios caminhos.

---

## 1. O que é `[MOLDE]`

O código do prismanage se divide em duas camadas com regras diferentes:

- **`src/lib/`** — utilitários **puros e compartilhados**. Não sabem que o
  prismanage existe; não importam de domínios; não contêm lógica de
  provider/integração específica.
- **Domínios (`src/github/`, `src/agent/`, `src/release/`, `src/wrangler/`,
  `src/content/`, `src/setup/`, `src/tools/`, etc.)** — módulos
  **auto-contidos** que implementam as ações e subcomandos do CLI. Seguem
  file-system routing (`<domain>/<action>/<subcommand>.mjs`) e podem ter
  sua própria `lib/` interna para código privado do domínio.

A fronteira importa porque `lib/` é **consumida por todos os domínios** — se
vazar lógica de GitHub, wrangler ou agent pra dentro dela, todo o resto do
CLI passa a carregar dependências que não usa, e o acoplamento explode.

---

## 2. A fronteira `[MOLDE]`

| Aspecto | `src/lib/` | Domínio (`src/<domain>/`) |
|---|---|---|
| **Quem consome** | Qualquer domínio | Só os subcomandos daquele domínio |
| **Pode importar de outro domínio?** | **Nunca** | Só de `lib/` ou de si mesmo |
| **Contém lógica de provider?** | Não | Sim (GitHub API, wrangler, etc.) |
| **Expõe subcomandos do CLI?** | Não | Sim (`<domain>/<action>/<sub>.mjs`) |
| **Pode ter `lib/` interna?** | N/A (é a lib) | Sim — para código privado do domínio |
| **Testabilidade** | Unitária pura (sem mocks de provider) | Pode precisar de fixtures do provider |

---

## 3. Critérios de decisão `[MOLDE]`

Para decidir onde colocar um módulo novo, responda na ordem:

1. **É usado por 2+ domínios?**
   - Sim → `src/lib/`
   - Não → domínio próprio
2. **Tem lógica específica de um provider/integração?** (GitHub API, Cloudflare
   wrangler, Slack, npm registry…)
   - Sim → domínio próprio, mesmo que só um lugar use hoje
   - Não → provavelmente `lib/`
3. **É regra de negócio do prismanage?** (fila de issues, pipeline, roster,
   journal, validação de playbook…)
   - Sim → domínio (faz parte do que o prismanage *é*, não de infraestrutura)
   - Não → prossiga
4. **É utilidade pura?** (fs, yaml, cache, cores, execução de comandos, parsing
   de .env, timezone)
   - Sim → `src/lib/`

**Regra prática:** na dúvida, comece no domínio. Promover pra `lib/` depois é
barato (só mover e ajustar imports); o inverso é caro (você espalhou lógica
de domínio num lugar que agora todo mundo importa).

---

## 4. O que vive em `src/lib/` hoje `[ESPECÍFICO — prismanage]`

Utilidades **genéricas** que qualquer domínio pode consumir:

| Arquivo | Responsabilidade |
|---|---|
| `cache.mjs` | Memoize in-process com TTL (`memoizeSync`, `memoizeAsync`) |
| `colors.mjs` | Formatação ANSI (sem ANSI em pipe) |
| `env-loader.mjs` | Hierarquia de `.env` (process > global > projeto) |
| `manage-config.mjs` | Carregamento de `.prismanage/config.json` |
| `run.mjs` | Execução de subprocessos (`sh`, `shAsync`, `run`) |
| `validation.mjs` | Schema validation genérica |
| `yaml.mjs` | Parsing YAML |
| `fs.mjs` | Utilidades de filesystem |
| `file-lock.mjs` | Lock de arquivo (mutex entre processos) |
| `timezone.mjs` | Conversão de timezone |
| `args.mjs` | Parsing de argumentos |
| `framework.mjs` | Base do framework de plugins |
| `schema.mjs` | Definições de schema para plugins |
| `specs.mjs` | Leitura de specs (`docs/especificacoes/`) |
| `spec-to-pr.mjs` | Conversão spec → PR description |
| `issue-ref.mjs` | Parsing de referências de issue (`#N`, substring) |
| `issues.mjs` | Helpers genéricos de issues |
| `roster.mjs` | Roster de agentes (nomes/papéis) |
| `personas.mjs` | Personas por papel |
| `models.mjs` | Catálogo de modelos |
| `providers.mjs` | Catálogo de providers |
| `provider-env.mjs` | Mapeamento provider → env vars |
| `roles.mjs` | Papéis (orquestrador, implementor, etc.) |
| `agents-registry.mjs` | Registro de agentes disponíveis |
| `vscode-profiles.mjs` | Profiles do VS Code |
| `tokens.mjs` | Validação de tokens |
| `elicitation.mjs` | Interação com usuário (prompts) |

### Casos ambíguos em `lib/`

Dois módulos merecem atenção porque parecem domínio, mas estão em `lib/`:

**`lib/wrangler.mjs`** — Helpers **read-only** para diagnóstico de config
wrangler (`wrangler.toml`). Usado por múltiplos plugins
(`setup/check/cloudflare`, `setup/check/wrangler`). É lib porque **não faz
deploy nem mutação** — só lê/parsa TOML e expõe funções de consulta. O
domínio `src/wrangler/` (que faz `wrangler run dev`, deploy, etc.) consome
este helper.

**`lib/github-secrets.mjs`** — Helpers para gerenciar GitHub secrets/environments.
Está em `lib/` porque é consumido por plugins de `setup/` e `release/` (mais
de um domínio). Importa `sh` de `github/lib/sh.mjs` — isto é uma exceção
consciente: o módulo é uma utilidade de "infra de secrets" que acontece de
usar `gh`, não lógica de domínio do GitHub.

> **Regra para casos ambíguos:** se um módulo "com cara de domínio" é usado
> por 2+ domínios **e** não contém fluxo de negócio (só leitura/parsing ou
> operações atômicas), pode ficar em `lib/`. Se crescer ou começar a ter
> fluxo, mova pro domínio e deixe um re-export fino em `lib/` se necessário.

---

## 5. O que vive em domínios hoje `[ESPECÍFICO — prismanage]`

Cada domínio é auto-contido e segue a estrutura `<domain>/<action>/<sub>.mjs`:

| Domínio | Ações | Exemplos de subcomandos |
|---|---|---|
| `github/` | `check/`, `sync/`, `make/`, `lib/` | `check context`, `sync push`, `make issue` |
| `agent/` | `check/`, `guard/`, `sync/`, `lib/` | `check status`, `guard here`, `sync start` |
| `release/` | `check/`, `make/`, `run/`, `lib/` | `check status`, `make release`, `run deploy` |
| `wrangler/` | `check/`, `run/`, `sync/`, `lib/` | `check status`, `run dev`, `sync deploy` |
| `setup/` | `check/`, `run/`, `lib/` | `check tokens`, `run claude`, `run hooks` |
| `tools/` | ações variadas | `make flaw`, `list` |
| `content/` | gerenciamento de conteúdo | specs, docs |
| `docs/` | scaffolding de docs | `make spec` |

A `lib/` **interna** de cada domínio (ex.: `github/lib/`) abriga código
**privado** daquele domínio — helpers que fazem sentido só ali. Exemplos:

- `github/lib/sh.mjs` — wrapper de `gh`/`git` com logging
- `github/lib/graphql.mjs` — queries GraphQL específicas do domínio
- `github/lib/transport/` — HTTP transport do GitHub
- `release/lib/contracts/` — contratos de pipeline de release
- `agent/lib/` — helpers de worktree e ciclo de agente

---

## 6. Estrutura interna de um domínio `[MOLDE]`

O padrão de file-system routing:

```
src/<domain>/
├── <action>/               # agrupamento por ação (check, sync, make, run, ...)
│   ├── <subcommand>.mjs    # cada subcomando é um arquivo
│   └── ...
├── lib/                    # (opcional) código privado do domínio
│   ├── helper-a.mjs
│   └── helper-b.mjs
└── (outros agrupamentos conforme necessidade)
```

**Registros** (`registry.mjs`, `index.mjs`) vivem dentro de cada domínio ou
em `src/factories/` (quando há factory/registry cross-domínio).

**Domínios NÃO importam uns aos outros diretamente.** Se `agent/` precisa de
algo que vive em `github/`, o caminho correto é:

1. Mover o código compartilhado pra `lib/` (se for realmente genérico).
2. Usar um contrato/factory em `src/factories/`.
3. Chamar via CLI (`prismanage github ...`) se for orquestração.

---

## 7. Regras práticas `[MOLDE]`

### Fazer

- ✅ Colocar em `lib/` só o que **pelo menos 2 domínios** consomem.
- ✅ Mover pra domínio quando o módulo de `lib/` começa a crescer em lógica
  específica de um provider.
- ✅ Manter `lib/` **livre de imports de domínio** — se `lib/cache.mjs`
  precisar importar de `github/`, algo está errado.
- ✅ Usar a `lib/` interna do domínio para código que só aquele domínio usa.
- ✅ Re-exportar de `lib/` se um helper de domínio virou utilidade
  compartilhada (wrapper fino, sem duplicar implementação).

### Não fazer

- ❌ Importar de `src/github/` dentro de `src/lib/`.
- ❌ Colocar lógica de GitHub API dentro de `lib/`.
- ❌ Duplicar um helper de `lib/` dentro de um domínio — importe.
- ❌ Criar domínio novo pra algo que é um arquivo de `lib/` (ex.: parser YAML).
- ❌ Usar `lib/` como "gaveta" — se não tem consumidor claro, não é lib.

### Checklist rápido (novo módulo)

```
□ Usado por 2+ domínios? → lib/
□ Tem provider-specific code? → domínio
□ É regra de negócio do prismanage? → domínio
□ É utilidade pura? → lib/
□ Na dúvida? → domínio (promover depois é barato)
```

---

## 8. Como isso se relaciona com o desacoplamento pragmático `[ESPECÍFICO]`

O plano canônico ([`packages/cli/docs/desacoplamento-pragmatico.md`](../../../packages/cli/docs/desacoplamento-pragmatico.md),
§2) define que o prismanage caminha pra **ports & adapters**: `src/lib/`
tende a abrigar os **ports** (contratos genéricos) e os domínios os
**adapters** (implementações específicas por provider). A fronteira
lib/domínio é a materialização prática dessa separação no layout de
arquivos.

Isso implica: um agente nunca deve precisar de `git`/`gh` cru — os
domínios encapsulam toda interação com providers, e `lib/` oferece
contratos que os domínios implementam, não atalhos que bypassam a camada.

---

## 9. Como isso se replica `[MOLDE]`

Outros repos que adotarem a convenção de domínios do prismanage devem:

1. Manter um diretório `src/lib/` para utilidades puras e compartilhadas.
2. Criar `src/<domain>/` por provider/integração/conceito de negócio.
3. Seguir file-system routing dentro de cada domínio.
4. Nunca permitir imports de domínio dentro de `lib/`.
5. Revisar periodicamente se módulos de `lib/` cresceram em lógica de
   domínio — se sim, movê-los.
6. Documentar casos ambíguos (como o `lib/wrangler.mjs` deste repo) para
   que futuros contribuidores/agentes não dupliquem nem movam errado.

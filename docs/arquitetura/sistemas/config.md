# Sistema de config

> **Pergunta canônica:** "Como o config é carregado, mergeado e como defaults ×
> overrides funcionam?"
>
> O sistema de config do senescal tem **3 camadas** (defaults → config do
> projeto → estado efêmero) e um invariante duro: **config versiona, estado não**.
> Todo módulo que precise de `owner`/`repo`/`site`/`paths` lê do mesmo objeto
> resolvido por `loadManageConfig()` — nada de hardcoded espalhado.
>
> **Replicação:** seções `[MOLDE]` são reutilizáveis por qualquer projeto
> consumidor do CLI. Seções `[ESPECÍFICO]` descrevem o senescal — outros
> repos as reescrevem com os próprios blocos/caminhos/contratos.
>
> **Relação com outros docs:** este documento foca no **carregamento e merge**
> do config. A resolução da raiz do projeto está em
> [`_engine/root.mjs`](../../../packages/cli/src/_engine/root.mjs) e o
> carregamento de variáveis de ambiente em
> [`lib/env-loader.mjs`](../../../packages/cli/src/lib/env-loader.mjs). Visão
> geral da arquitetura em [`../visao-geral.md`](../visao-geral.md).

---

## 1. O que é `[MOLDE]`

O **config** do senescal é o **arquivo JSON versionado** que descreve o
projeto consumidor para o CLI: quem é o dono do repo, qual o site, quais os
paths de `app/`/`docs/`/`hooks/`, como o board do GitHub está mapeado, quais
labels de issue usar, etc. Ele vive **ao lado do código** (commitado no git do
projeto) e o CLI o lê em toda invocação para saber "onde estou e como me
comportar neste repo".

O config não é um `.env` (que carrega **segredos**), não é um banco (que
carrega **estado mutável**) e não é um manifesto de build (que descreve
artefatos). Ele é o **contrato entre o time e o CLI**: o que o time declara
sobre o projeto, o CLI cumpre.

---

## 2. Separação config × state `[MOLDE]`

Invariante canônico — quebrar isto é a causa-raiz da maioria dos bugs de
"funciona na minha máquina":

| Tipo | Onde vive | Versionado? | Exemplos |
|---|---|---|---|
| **Config** | `.senescal/config.json` | **sim** (commitado) | `repo.owner`, `paths.docs`, `issues.labels`, `specs.status_enum` |
| **Config local** | `.senescal/config.local.json` | **não** (gitignored) | overrides de máquina (timezone, worktreesDir absoluto) |
| **Estado efêmero** | `.senescal/sessions.json`, `.senescal/agents-state.json`, `.senescal/.milestone-active.json` | **não** (gitignored) | sessão ativa, lock de agente, milestone em uso |
| **Segredos** | `.env` (projeto) / `~/.senescal/.env` (global CLI) | **não** (gitignored) | tokens de GitHub, API keys, URLs de infra |

**Regra-resumo:** config = histórico do produto (commita); estado = máquina
(não commita). `git status` do projeto deve mostrar apenas trabalho de código,
nunca cache de agente ou sessão. A separação é física (arquivos diferentes no
`.gitignore`), não lógica.

**Fonte:** [`fronteiras-de-propriedade.md`](../camadas/fronteiras-de-propriedade.md)
§"Config versionada; estado efêmero não".

---

## 3. Camadas de config `[MOLDE]`

Quatro camadas, em ordem de precedência (da mais específica para a mais
genérica):

```
┌───────────────────────────────────────────────────────────────┐
│ 1. process.env  (shell / CI / IDE)         ← maior precedência│
│ 2. .senescal/config.local.json           ← overrides máquina│
│ 3. .senescal/config.json (base)          ← contrato do time │
│ 4. DEFAULT_PATHS + defaults embutidos      ← fallback do CLI  │
└───────────────────────────────────────────────────────────────┘
```

Cada camada **sobrescreve a de baixo**, nunca concatena. O merge de 2 sobre 3
é **profundo** (`deepMerge` recursivo); o merge de 4 sobre 3 é **raso** (só o
bloco `paths`). Detalhes em §5 e §6.

---

## 4. Estrutura do config `[ESPECÍFICO — senescal]`

O `.senescal/config.json` organiza-se em blocos de topo. Cada bloco tem
responsabilidade definida; novos blocos são aditivos (o CLI fail-soft por
campo):

| Bloco | Responsabilidade | Campos típicos |
|---|---|---|
| `site` | Metadados do site consumido | `url`, `name`, `description` |
| `repo` | Identidade do repositório | `owner`, `name` |
| `paths` | Overrides dos defaults de diretório | `app`, `dist`, `data`, `content`, `docs`, `cms`, `hooks` |
| `githubProject` | Mapeamento do GitHub Project Board | `number`, `projectId`, `repoId`, `statusFieldId`, `statusOptions`, `typeOptions`, `customFields` |
| `agents` | Orquestração multi-agente | `worktreesDir`, `integrationBranch`, `branchPrefix`, `personas` (fallback depreciado — fonte é `.senescal/agents.json`) |
| `git` | Comportamento git | `autoSync`, `remote` |
| `specs` | Convenção das specs de feature | `root`, `anchor`, `required_files`, `status_enum`, `required_frontmatter`, `stale_days` |
| `issues` | Criação automática de issues | `labels` (severity→label), `default_assignee`, `title_prefix` |
| `journal` | Atores do diário de ciclo | `actors` (mapa role→provedor de IA) |
| `wrangler` | Environments do Cloudflare | ambientes nomeados com `accountId`, `routes`, vars |
| `infra` | Infra opcional do projeto | `coolify.baseUrl`, `pocketbase.url` |

Blocos desconhecidos são **preservados** (forward-compat): o CLI não remove
chaves que não reconhece ao fazer `updateManageConfig()`.

> **Inertes:** `agents.defaultProvider` e `agents.providers.*` não são lidos
> por nenhum código em `src/` (o domínio de providers foi removido em
> `c84541d`; `lib/schema.mjs` não declara essas chaves) — ver
> `packages/cli/docs/providers.md` §Config (`agents.*`) e o contrato em
> `../contratos/config-contract.md` §4. Se existirem num config antigo, são
> silenciosamente ignoradas.

**Documentação inline:** campos iniciados com `_` (ex.: `_metadata`) ou
terminados em `_note` (ex.: `paths_note`) são **ignorados pelo merge e pelo
loader** — servem como comentários estruturados no JSON. Use-os para explicar
decisões do config sem precisar de um README separado.

**Fonte canônica do shape:** template de scaffold em
[`packages/cli/templates/manage.config.example.json`](../../../packages/cli/templates/manage.config.example.json).

---

## 5. Carregamento `[MOLDE]`

O entry-point é `loadManageConfig()` em
[`lib/manage-config.mjs`](../../../packages/cli/src/lib/manage-config.mjs). O
fluxo completo:

```
resolveConfigPath()
  ├─ existe .senescal/config.json?  → canônico (legacy=false)
  ├─ existe manage.config.json?       → legado   (legacy=true, warn 1x)
  └─ nenhum                           → aponta pro canônico (fail-soft)

loadManageConfig()
  ├─ lê BASE (canonical ou legado)    → parse JSON
  ├─ lê LOCAL (config.local.json)     → parse JSON (pode não existir)
  ├─ se ambos null                    → retorna { _root: root }
  ├─ senão deepMerge(base, local)     → objetos mesclam recursivo;
  │                                      arrays/escalares substituem
  └─ força merged._root = raiz da BASE (local NUNCA define _root)
```

**Detalhes importantes:**

- **Cache por mtime**: o resultado é cacheado em memória e invalidado quando o
  `mtime` da base OU do local muda — edits em runtime são vistos sem restart.
- **`_root` é sagrado**: sempre derivado do arquivo BASE, nunca do local. Isso
  impede que um override de máquina troque a raiz do projeto.
- **Fail-soft no loader, fail-loud no consumidor**: o loader retorna `{}` se
  o arquivo não existir; os módulos que precisam de um campo específico
  (ex.: `github/lib/config.mjs`) lançam mensagem clara quando o campo falta.
- **`updateManageConfig(patch)`** grava **sempre na base**, nunca no local —
  é usado pelo `setup` para persistir IDs descobertos (ex.: `projectId` do
  GitHub Project). Merge raso por bloco de topo; invalida o cache.

### 5.1 Merge de paths (`resolvePaths`)

`resolvePaths(root, cfg)` em
[`_engine/root.mjs`](../../../packages/cli/src/_engine/root.mjs) constrói o
objeto `paths` absoluto. O merge do bloco `paths` é **raso** sobre os
defaults:

```js
// _engine/root.mjs — DEFAULT_PATHS (fonte única dos defaults)
export const DEFAULT_PATHS = Object.freeze({
  app:     'app',
  dist:    'app/dist',
  data:    'app/src/data',
  content: 'app/src/content',
  docs:    'docs',
  cms:     'backend',
  hooks:   'senescal/hooks',
});

export function resolvePaths(root, cfg = {}) {
  const rel = { ...DEFAULT_PATHS, ...(cfg?.paths ?? {}) };  // merge raso
  const abs = { root: nodePath.resolve(root) };
  for (const [key, relPath] of Object.entries(rel)) {
    abs[key] = nodePath.resolve(root, relPath);
  }
  abs.scripts = PACKAGE_ROOT;   // SEMPRE o dir do próprio CLI, não configurável
  return abs;
}
```

**Consequência:** para mudar só `paths.docs`, basta declarar `"paths": { "docs":
"documentation" }` no config — os demais defaults permanecem. `scripts` não é
configurável (é o `packageRoot` do CLI, onde vivem `templates/` e o `bin/`).

---

## 6. Variáveis de ambiente `[MOLDE]`

Segredos e URLs de infra **nunca** vão no config.json — vão em `.env`. O
carregamento é hierárquico via
[`lib/env-loader.mjs`](../../../packages/cli/src/lib/env-loader.mjs):

```
┌────────────────────────────────────────────────────────────────┐
│ 1. process.env  (shell/CI/IDE export)     ← vence tudo        │
│ 2. ~/.senescal/.env  (global CLI)       ← shared entre repos│
│ 3. <root>/.env  (projeto consumidor)      ← fallback local    │
└────────────────────────────────────────────────────────────────┘
```

Camadas inferiores **só preenchem chaves ausentes** — nunca sobrescrevem o que
já existe em `process.env`. Isso permite que um `export GH_TOKEN=...` no shell
sobrescreva o token do `.env` do projeto (útil para testes/CI).

O parser é determinístico (`KEY=VALUE`, sem expansão de variáveis, `#` comenta)
e o loader rastreia a **origem vencedora** de cada chave (`process`,
`cli-global`, `project`) — `senescal setup check env` mostra de onde a
variável veio **sem expor o valor**.

**Resolução do `.env` global** (primeiro que existir):

1. `$SENESCAL_CLI_ROOT/.env` (se definido)
2. `~/.senescal/.env` (convenção do usuário)
3. `<packageRoot>/.env` (dev do próprio CLI)

---

## 7. Config local `[MOLDE]`

`.senescal/config.local.json` é o **escape-hatch por máquina**. Ele existe
para que overrides que **não fazem sentido para o time** (caminhos absolutos de
worktree, board pessoal de teste, timezone) vivam fora do config versionado.

**Regras de uso:**

- **GITIGNORED** — o `.gitignore` canônico do senescal já exclui
  `.senescal/config.local.json`. Nunca commitar.
- **Merge profundo sobre a base** — objetos mesclam recursivo; arrays e
  escalares **substituem** (não concatenam). Exemplo: se a base tem
  `agents.personas.implementor` e o local também, o local vence inteiro.
- **`_root` nunca vem do local** — mesmo que o local declare `_root`, o loader
  o descarta e usa o da base (protege contra override acidental da raiz).
- **Local sem base funciona** — se só o local existir, o loader trata a base
  como `{}` e emite warn 1x por processo lembrando de criar
  `.senescal/config.json`.

**Quando usar:**

| Situação | Vai no local |
|---|---|
| Worktrees num disco diferente (`/tmp/projeto-worktrees`) | sim |
| Board pessoal de teste (número diferente do time) | sim |
| Timezone da máquina | sim (mas prefira `settings.local.json` do Claude) |
| `repo.owner` do projeto | **não** — vai na base |
| `specs.status_enum` | **não** — é convenção do time, vai na base |

Template de referência:
[`packages/cli/templates/config.local.example.json`](../../../packages/cli/templates/config.local.example.json).

---

## 8. Exemplo real `[ESPECÍFICO — senescal]`

Trecho do `.senescal/config.json` **deste próprio repositório** (vals
reduzidos para clareza):

```jsonc
{
  "site": {
    "url": "https://github.com/matheusmaiberg/senescal",
    "name": "senescal",
    "description": "CLI de gestão de projetos GitHub com orquestração de agentes"
  },
  "repo": { "owner": "matheusmaiberg", "name": "senescal" },
  "paths": {
    "docs":  "docs",
    "hooks": "packages/cli/hooks"
    // demais paths usam DEFAULT_PATHS — omitir = default
  },
  "githubProject": {
    "number": 5,
    "projectId": "PVT_kwHOBxvlyc4Bcqh_",
    "repoId": "R_kgDOPw1oRQ",
    "statusFieldId": "PVTSSF_lAHOBxvlyc4Bcqh_zhXRo9k",
    "statusOptions": { "todo": "f75ad846", "in_progress": "47fc9ee4", "done": "98236657" }
  },
  "issues": {
    "labels": { "error": "bug", "warn": "enhancement", "info": "documentation" },
    "default_assignee": "matheusmaiberg",
    "title_prefix": ""
  },
  "agents": {
    "worktreesDir": "worktrees",
    "integrationBranch": "master",
    "branchPrefix": "agent/"
  },
  "git": { "autoSync": true, "remote": "origin" },
  "specs": {
    "root": "docs/especificacoes", "anchor": "prd.md",
    "required_files": ["prd.md", "ears.md", "tasks.md", "tests.md",
                       "status.md", "decisions.md", "context.md"],
    "status_enum": ["draft","not-started","in-progress","blocked","shipped","done"]
  }
}
```

**Note:**

- `paths` declara só `docs` e `hooks` — os demais (`app`, `dist`, `data`,
  `content`, `cms`) vêm dos `DEFAULT_PATHS` via merge raso.
- `_note` e campos iniciados com `_` são documentação inline, não afetam o
  loader.
- O bloco `githubProject.statusOptions` mapeia nomes canônicos (`todo`,
  `in_progress`, `done`) para os IDs hex do board real do GitHub — isso é o
  que permite ao CLI atualizar status de card sem hardcoded.

Fonte completa: [`.senescal/config.json`](../../../.senescal/config.json).

---

## 9. Como isso se replica `[MOLDE]`

Para adotar o mesmo sistema de config num outro projeto consumidor:

1. **Crie `.senescal/config.json`** na raiz do repo com os blocos que o CLI
   espera (use `manage.config.example.json` como checklist). Commit.
2. **Nunca commite `.senescal/config.local.json`** — o template já vem com
   `_note` indicando que é gitignored. Use para overrides de máquina.
3. **Segredos em `.env`**, nunca no config. O CLI carrega
   `~/.senescal/.env` (global) e `<root>/.env` (projeto) automaticamente.
4. **Para mudar paths**, declare só os que divergem do `DEFAULT_PATHS` — o
   merge raso completa o resto. `scripts` não é configurável.
5. **`_root` é sagrado** — nunca declare no config (nem no local). É derivado
   automaticamente do caminho do arquivo.
6. **Forward-compat**: blocos desconhecidos são preservados pelo loader — você
   pode extender o config com blocos do seu domínio sem precisar mudar o CLI.

Regra de ouro: **se o valor é igual para todo o time, vai no config; se é
diferente por máquina, vai no local; se é segredo, vai no .env.** Qualquer
outra distribuição é drift esperando acontecer.

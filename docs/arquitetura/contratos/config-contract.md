# Shape do `.senescal/config.json` — fonte única do contrato

> **Pergunta canônica:** "Quais blocos, campos e defaults o config do senescal aceita?"
> **[ESPECÍFICO]** — referência do shape (não do carregamento/merge; estes em `docs/arquitetura/sistemas/config.md`).

## 1. O que é `[ESPECÍFICO]`

O contrato entre o time e o CLI: um JSON versionado (`.senescal/config.json`) + um override local por máquina (`.senescal/config.local.json`, gitignorado) que, combinados, determinam **todo** o comportamento do senescal — paths, owner/repo, IDs do GitHub Project, personas, regras de specs, labels de issues. O loader faz deepMerge (objetos mesclam recursivamente; arrays/escalares do local substituem). O bloco `_root` é sagrado (derivado pelo loader, nunca escrito).

## 2. Blocos de topo — tabela única

| Bloco | Responsabilidade | Campos típicos |
|---|---|---|
| `site` | Metadados do projeto consumido | `url`, `name`, `description` |
| `repo` | Identificação GitHub | `owner`, `name` |
| `paths` | Paths relativos ao root (merge sobre `DEFAULT_PATHS`) | `app`, `dist`, `data`, `content`, `docs`, `cms`, `hooks` |
| `githubProject` | IDs do GitHub Projects board | `number`, `projectId`, `repoId`, `statusFieldId`, `statusOptions`, `typeOptions`, `customFields` |
| `agents` | Multi-agente (worktrees, personas) | `worktreesDir`, `integrationBranch`, `branchPrefix`, `personas` (fallback) |
| `git` | Auto-sync / remote | `autoSync` (bool), `remote` (string) |
| `specs` | Convenção de `docs/especificacoes/<feature>/` | `root`, `anchor`, `required_files`, `optional_files`, `status_enum`, `required_frontmatter`, `frontmatter_file`, `skip_dirs`, `stale_days` |
| `issues` | Criação automática de issues | `labels` (severity→GitHub label), `default_assignee`, `title_prefix` |
| `journal` | Atores do diário (`--actor`) | `actors` — mapa `{ "nome": { "provider": "..." } }` (mescla sobre defaults) |
| `wrangler` | Ambientes Cloudflare Pages/Workers | `environments` (production/preview/dev), bindings |
| `infra` | Infra do consumidor | (livre — o senescal preserva) |

> `_note` / `_` / `_*_note` são campos de documentação inline — JSON aceita, CLI ignora, humanos leem. Blocos desconhecidos são preservados (deepMerge não descarta).

## 3. Bloco `paths` — defaults embutidos (`_engine/root.mjs` → `DEFAULT_PATHS`)

| Chave | Default | Descrição |
|---|---|---|
| `app` | `app` | raiz do app/frontend |
| `dist` | `app/dist` | saída de build |
| `data` | `app/src/data` | dados estruturados |
| `content` | `app/src/content` | conteúdo (MDX, etc.) |
| `docs` | `docs` | documentação do projeto |
| `cms` | `backend` | backend/CMS |
| `hooks` | `senescal/hooks` | hooks customizados do consumidor |
| `scripts` | (SEMPRE `packageRoot` do CLI) | **não-configurável** — aponta para o dir do próprio senescal |

Merge raso: `DEFAULT_PATHS ← cfg.paths`. Qualquer chave omitida usa o default.

## 4. Bloco `agents` — sub-campos

| Campo | Tipo | Default | Descrição |
|---|---|---|---|
| `worktreesDir` | string | `worktrees` | dir das worktrees isoladas (gitignorado) |
| `integrationBranch` | string | `master` | branch-alvo de merge dos agentes |
| `branchPrefix` | string | `agent/` | prefixo das branches criadas por `agent sync start` |
| `defaultProvider` / `providers` | — | — | **Inertes/removidos.** Nenhum código em `src/` lê essas chaves (grep sem ocorrências; `lib/schema.mjs` não as declara) — o domínio de providers foi removido em `c84541d`; a fonte vigente é `packages/cli/docs/providers.md` §Config (`agents.*`). Se existirem num config antigo, são silenciosamente ignoradas e podem ser removidas sem mudança de comportamento |
| `personas` | object | `{}` | **Fallback depreciado** — fonte canônica é `.senescal/agents.json#personas` (`src/lib/agents-registry.mjs`, `resolvePersonasSource()`). Mapa `role → { group?, name, title?, voice?, githubLogin?, tokenEnv?, email?, claudeAgent?, provider?, model? }`. **Modo leve:** só `name` é obrigatório (± `title`/`voice`); **modo completo:** `tokenEnv` declarado (NOME da env var, nunca o valor) exige `githubLogin` — é atômico (`src/lib/personas.mjs`) |

## 5. Bloco `specs`

| Campo | Tipo | Default | Descrição |
|---|---|---|---|
| `root` | string | `docs/especificacoes` | raiz das specs de feature |
| `anchor` | string | `prd.md` | arquivo-âncora (indica feature existente) |
| `required_files` | string[] | `[prd,ears,tasks,tests,status,decisions,context].md` | arquivos obrigatórios do núcleo |
| `optional_files` | string[] | `[runbook.md]` | arquivos opcionais reconhecidos |
| `status_enum` | string[] | `draft, not-started, in-progress, blocked, shipped, done` | estados válidos no frontmatter |
| `required_frontmatter` | string[] | `feature, type, status, updated` | chaves obrigatórias do frontmatter |
| `frontmatter_file` | string | `status.md` | arquivo que carrega o frontmatter canônico |
| `skip_dirs` | string[] | `[_template]` | dirs ignorados no scan |
| `stale_days` | number | `60` | dias sem `updated` para considerar stale |

## 6. Bloco `issues`

| Campo | Tipo | Default | Descrição |
|---|---|---|---|
| `labels` | object | `{ error: "bug", warn: "enhancement", info: "documentation" }` | mapa severity → label GitHub |
| `default_assignee` | string | `""` | login atribuído por default às issues automáticas |
| `title_prefix` | string | `""` | prefixo opcional no título (ex.: `[senescal] `) |

## 7. Bloco `githubProject`

| Campo | Tipo | Default | Descrição |
|---|---|---|---|
| `number` | number | (provisionado) | número do Projects board |
| `projectId` | string | `""` | ID global (`PVT_...`) — preenchido por `setup run github` |
| `repoId` | string | `""` | ID do repo (`R_...`) |
| `statusFieldId` | string | `""` | ID do campo Status (`PVTSSF_...`) |
| `statusOptions` | object | `{}` | `todo`/`in_progress`/`done` → optionId; deve bater com o board real |
| `typeOptions` | object | `{}` | tipos de item → optionId |
| `customFields` | object | `{}` | campos customizados do board (opcionais) |

## 8. Convenções

- Campos `_note`, `_`, `_*_note` são **documentação inline** — preservados, nunca lidos pelo CLI.
- Blocos desconhecidos são **preservados** pelo `deepMerge` (o senescal não descarta o que não conhece).
- `_root` é **sagrado** — sempre derivado pelo loader a partir do path do arquivo base (nunca escrito manualmente; sobrescrito a cada `loadManageConfig()`).
- `updateManageConfig()` grava **sempre** no arquivo base (nunca no `config.local.json`); merge raso por bloco de topo.

## 9. Defaults — comportamento quando o campo não está no config

| Campo/estrutura | Comportamento se ausente |
|---|---|
| Bloco `paths` | Usa `DEFAULT_PATHS` inteirinho (`app`, `dist`, `data`, `content`, `docs`, `cms`, `hooks`) |
| Bloco `agents` | Usa defaults literais da tabela §4 (`worktrees`, `master`, `agent/`, `{}`) — `defaultProvider`/`providers` não têm default porque são inertes (ver §4) |
| Bloco `git` | `autoSync: true`, `remote: origin` |
| Bloco `specs` | Valores da tabela §5 |
| Bloco `issues.labels` | Mapa severity→label default (`error`→`bug`, `warn`→`enhancement`, `info`→`documentation`) |
| Bloco `issues.default_assignee` | String vazia (sem assignee automático) |
| Bloco `githubProject` | Comandos que exigem board degradam com mensagem clara (sem throw) |
| Bloco `journal.actors` | Registry canônico interno; config mescla sobre ele |
| Bloco `wrangler` | Ambientes default do wrangler CLI (`production`, `preview`, dev local) |
| Arquivo **ausente** (nenhum dos dois) | Loader retorna `{ _root }` (fail-soft; consumidores fail-loud por campo) |

## Fontes canônicas

- `.senescal/config.json` — config real deste repo (exemplo concreto).
- `packages/cli/templates/manage.config.example.json` — template de scaffold (todos os blocos).
- `packages/cli/src/_engine/root.mjs` — `DEFAULT_PATHS` (§3).
- `packages/cli/src/lib/manage-config.mjs` — loader, deepMerge, `_root`, `updateManageConfig` (§8).
- `docs/arquitetura/sistemas/config.md` — sistema completo (carregamento, camadas, hierarquia .env) — **este contrato não o reescreve**.

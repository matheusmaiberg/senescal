# Motor do CLI (`_engine/`)

> **Pergunta-canônica:** "Como o CLI descobre, roteia e executa comandos?"
>
> O motor do senescal é a camada que transforma `argv` em `plugin.run(ctx)`.
> Vive em `packages/cli/src/_engine/` — nove arquivos com responsabilidade
> única, nenhum registro manual. Este documento complementa o princípio
> [`file-system-routing.md`](../principios/file-system-routing.md): lá está o
> *por que* file-system routing; aqui está o *como* por dentro.
>
> **Replicação:** seções `[MOLDE]` são reutilizáveis por qualquer CLI que
> adote a convenção domain/action/subcommand. Seções `[ESPECÍFICO]` descrevem
> o senescal.

---

## 1. O que é `[MOLDE]`

É o **núcleo de roteamento e execução** do CLI. Recebe a linha de comando,
resolve a raiz do projeto consumidor, descobre quais plugins existem no disco,
monta o contexto de execução (`ctx`) e delega ao `run()` do plugin correto.
Nenhum outro módulo do senescal sabe "qual comando existe" — essa informação
nasce exclusivamente aqui, por varredura de filesystem.

O motor substituiu cálculos ad-hoc de raiz espalhados (`resolve(__dirname,
'..', '..', '..')`) por uma fonte única ([`root.mjs`](../../../packages/cli/src/_engine/root.mjs))
e consolidou três listas duplicadas de actions válidas num único set
([`actions.mjs`](../../../packages/cli/src/_engine/actions.mjs)).

---

## 2. Os 9 arquivos `[ESPECÍFICO — senescal]`

| Arquivo | Responsabilidade | Fonte-de-verdade |
|---|---|---|
| [`root.mjs`](../../../packages/cli/src/_engine/root.mjs) | Resolução da raiz do projeto + paths canônicos. Memoizado por processo. | `PACKAGE_ROOT`, `DEFAULT_PATHS`, `resolveProjectRoot()` |
| [`discover.mjs`](../../../packages/cli/src/_engine/discover.mjs) | File-system routing: varre `src/` em 3 níveis, cache por manifesto, cache-busting por `?v=mtimeMs`. | `discoverAll()`, `discoverPlugin()` |
| [`actions.mjs`](../../../packages/cli/src/_engine/actions.mjs) | Set de actions válidas (8: `check`, `make`, `sync`, `run`, `list`, `create`, `guard`, `phase`). Compartilhado com `bin/` e `discover.mjs`. | `VALID_ACTIONS` |
| [`orchestrator.mjs`](../../../packages/cli/src/_engine/orchestrator.mjs) | Roda todos os `check/*` de um domain em sequência, com timeout e fail-fast. | `runChecksForDomain()` |
| [`context.mjs`](../../../packages/cli/src/_engine/context.mjs) | Monta o `ctx` (logger, paths, config, args, env) injetado em cada plugin. | `buildContext()` |
| [`list.mjs`](../../../packages/cli/src/_engine/list.mjs) | Listagem de plugins/domains/actions para `senescal list`. | `listPlugins()`, `printList()` |
| [`status.mjs`](../../../packages/cli/src/_engine/status.mjs) | Snapshot do projeto: git, plugins por domain, wrangler, milestone ativo. | `getStatus()` |
| [`validate.mjs`](../../../packages/cli/src/_engine/validate.mjs) | Validação de contrato de plugin (`run()`, `severity`, `when`) e de resultado. | `validatePlugin()`, `validateResultItem()` |
| [`runner.mjs`](../../../packages/cli/src/_engine/runner.mjs) | Execução do plugin: chama `plugin.run(ctx)`, monta o envelope de resultado e classifica erros em error-response (`ConfigError`/esperados ⇒ `unexpected: false`; genérico ⇒ `true`). | `runPlugin()`, `makePluginErrorResponse()` |

---

## 3. Fluxo de execução `[MOLDE]`

Do `argv` ao `plugin.run(ctx)`:

```
bin/senescal.mjs
  │  ① seta SENESCAL_ROOT (resolveProjectRoot()) ANTES de qualquer import dinâmico
  │  ② loadEnvHierarchy() — process.env > .env global > .env do projeto
  │  ③ heurística: argv[1] ∈ VALID_ACTIONS? → domain-first
  │     meta-comando? → list / status / check <domain>
  │
  ├─ domain-first ──────────────────────────────────────────────────────┐
  │   discoverPlugin(domain, action, subcommand)                        │
  │     → assertSafePath + isSafeName (path traversal guard)            │
  │     → import(url?v=mtimeMs)                                         │
  │     → mod.default                                                   │
  │                                                                     │
  │   buildContext(argsRestantes, { jsonMode })                         │
  │     → { log, paths, config, args, env, envSources, envFiles }       │
  │                                                                     │
  │   plugin.run(ctx) ──────────────────────────────────────────────────┘
  │
  ├─ senescal check <domain> ─────────────────────────────────────────┐
  │   runChecksForDomain(domain, opts)                                  │
  │     → discoverAll() filtra p.domain===domain && p.action==='check'  │
  │     → runPlugin() em sequência, timeout 120s, fail-fast em error    │
  │     → resultado agregado { ok | warn | error }                      │
  │                                                                     │
  │                                                                     │
  └─ senescal list [domain] ─────────────────────────────────────────┐
      listPlugins({ domain, action })                                   │
        → discoverAll() + filtros                                       │
        → printList() (TTY: cores; pipe: texto puro)                    │
      printSubcommandList() (quando falta o subcommand)                 │
                                                                      ──┘
```

O entry-point **nunca** importa diretamente `discover.mjs`, `list.mjs`,
`orchestrator.mjs` ou `status.mjs` — todos são `await import(...)` com
`pathToFileURL`, depois que `SENESCAL_ROOT` já está setado. Isso garante que
o memo do `root.mjs` nasce com o valor correto.

---

## 4. Resolução de raiz `[MOLDE]`

`resolveProjectRoot()` ([`root.mjs`](../../../packages/cli/src/_engine/root.mjs))
resolve **uma vez por processo** e memoiza em `_rootCache`. Precedência:

| # | Fonte | Condição |
|---|---|---|
| 1 | `process.env.SENESCAL_ROOT` | Absoluto e existente. O `bin/` seta isto 1x na inicialização. |
| 2 | walk-up a partir de `process.cwd()` | 1º dir com `.senescal/config.json` (canônico) ou `manage.config.json` (legado). |
| 3 | `git rev-parse --show-toplevel` | Best-effort; retorna `null` se não for repo. |
| 4 | fallback legado | `resolve(PACKAGE_ROOT, '..')` — UM `..` a partir do dir que contém `bin/` e `src/`. |

`resolvePaths(root, cfg)` constrói o objeto de paths absoluto: merge raso de
`DEFAULT_PATHS` com o bloco `paths` do config, cada valor resolvido relativo à
raiz. `scripts` é **sempre** o `PACKAGE_ROOT` (dir do próprio CLI) —
independente do config, porque templates e hooks vivem no pacote.

```js
// root.mjs — DEFAULT_PATHS (relativos ao root)
export const DEFAULT_PATHS = Object.freeze({
  app:     'app',
  dist:    'app/dist',
  data:    'app/src/data',
  content: 'app/src/content',
  docs:    'docs',
  cms:     'backend',
  hooks:   'senescal/hooks',
});
```

---

## 5. Contexto de execução (`ctx`) `[MOLDE]`

Todo plugin recebe **um único objeto** — `ctx` — como argumento do `run()`.
É a única interface entre o motor e os plugins; `process.env` é acessado
diretamente nos plugins quando necessário, mas o `ctx` carrega as fontes já
rastreadas.

```js
// context.mjs — buildContext()
return {
  log:         makeLogger(jsonMode),       // info/warn/error/debug/success
  paths:       resolvePaths(root, cfg),    // { root, app, dist, data, ... }
  config:      cfg,                        // .senescal/config.json mergeado
  args:        parseArgs(args),            // { positional[], flags{}, _ }
  env:         process.env,                // referência direta
  envSources:  getLoadedSources(),         // { VAR: 'file:/path/.env' | 'process' }
  envFiles:    getLoadedFiles(),           // paths dos .env carregados
};
```

O logger respeita TTY: cores ANSI só quando `stdout.isTTY` — em pipe
(agente/CI) sai texto puro, sem códigos de escape.

---

## 6. Ordem de inicialização `[ESPECÍFICO — senescal]`

O `bin/senescal.mjs` executa esta sequência **antes** de qualquer import
dinâmico do `_engine`:

```js
// ① Resolve a raiz UMA vez e propaga via env
process.env.SENESCAL_ROOT = process.env.SENESCAL_ROOT || resolveProjectRoot();
process.env.SENESCAL_CLI_ROOT = process.env.SENESCAL_CLI_ROOT || PACKAGE_ROOT;

// ② Carrega .env hierarchy (global do senescal + do projeto)
const { sources: _envSources } = loadEnvHierarchy();

// ③ Meta-comandos (list, status, check <domain>) → import dinâmico do _engine
// ④ Domain-first → VALID_ACTIONS como set canônico
const DOMAIN_FIRST_ACTIONS = VALID_ACTIONS;
```

A ordem é invariante: **SENESCAL_ROOT antes de qualquer `await import()`**.
Se alguém inverter, o `root.mjs` recalcula via walk-up em vez de reusar o valor
do `bin/`, e o comportamento diverge entre execuções.

---

## 7. Regras práticas `[MOLDE]`

### O que **NÃO** tocar no `_engine/` sem motivo

- ❌ Adicionar um arquivo em `_engine/` para "registrar" um plugin. O motor
  não é um registry — o registro é o filesystem.
- ❌ Editar `actions.mjs` sem atualizar este doc, a
  [`visao-geral.md`](../visao-geral.md) e o `file-system-routing.md`. É a
  fonte única — drift aqui quebra o routing silenciosamente.
- ❌ Mudar a precedência de `resolveProjectRoot()` sem validar o fallback
  legado (monorepo vs consumidor vendorizado).
- ❌ Exportar estado mutável do `_engine/` — todo módulo aqui é puro ou
  memoiza com cache invalidável (`resetProjectRootCache()`).

### Quando editar o `_engine/` é legítimo

- ✅ Nova action → adicionar em `VALID_ACTIONS` (`actions.mjs`) + atualizar
  docs. É o **único** ponto de edição manual do vocabulário do CLI.
- ✅ Novo meta-comando (`senescal <algo>`) → tratar no `bin/` antes do
  dispatch domain-first; o motor não precisa saber.
- ✅ Novo campo no `ctx` → adicionar em `buildContext()` e documentar o
  contrato aqui.
- ✅ Nova validação de contrato → `validate.mjs` é o lugar.

---

## 8. Exemplos reais `[ESPECÍFICO — senescal]`

### 8.1 Descoberta com cache por manifesto

```js
// discover.mjs — discoverAll()
const fromManifest = await loadManifest();
if (fromManifest) {
  return fromManifest.sort(/* ... */);   // evita importar 110+ módulos
}
// ... fallback: varredura completa do disco
```

O manifesto (`.plugin-manifest.json`) só é usado se cada plugin listado tiver
`mtime` e `size` iguais ao disco. Caso contrário, descarta e re-varre.

### 8.2 Path safety (dupla barreira)

```js
// discover.mjs
function assertSafePath(...parts) {
  const abs = nodePath.resolve(...parts);
  if (!abs.startsWith(SRC_DIR + nodePath.sep) && abs !== SRC_DIR) {
    throw new Error(`Caminho fora de scripts/src: ${abs}`);
  }
  return abs;
}

function isSafeName(name) {
  return typeof name === 'string' && name.length > 0
    && !name.includes('..') && !nodePath.isAbsolute(name)
    && /^[A-Za-z0-9_.-]+$/.test(name);
}
```

### 8.3 Validação de contrato

```js
// validate.mjs — validatePlugin()
if (typeof plugin.run !== 'function') {
  errors.push('falta a função run(ctx)');
}
if (plugin.severity !== undefined && !isValidSeverity(plugin.severity)) {
  errors.push(`severity inválida: ${JSON.stringify(plugin.severity)}`);
}
```

O runner rejeita plugins com `severity` fora de `['error', 'warn', 'info']`
antes de executar — erro de contrato é detectado na descoberta, não no meio
da execução.

---

## 9. Como isso se replica `[MOLDE]`

Para adotar este motor num CLI diferente:

1. **Copie os 9 arquivos** do `_engine/` — são ~1.230 linhas no total, sem
   dependências externas além de `node:*` e `src/lib/` (cores, args,
   env-loader, manage-config).
2. **Troque `DEFAULT_PATHS`** pelas convenções do seu projeto.
3. **Mantenha a precedência de resolução** (env → config walk-up → git → fallback)
   — ela funciona tanto em monorepo quanto em projeto standalone.
4. **Gere o manifesto** como passo de build/CI — em dev, a varredura completa
   é rápida o suficiente; em produção com 110+ plugins, o manifesto corta o
   tempo de inicialização pela metade.
5. **Não adicione um "registro explícito"** "só para ajudar o discovery". Se
   precisar disso, o princípio está furado — volte ao
   [`file-system-routing.md`](../principios/file-system-routing.md) §2.

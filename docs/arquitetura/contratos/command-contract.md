# Contrato de um subcomando CLI (plugin) `[MOLDE]`

> Consulta rápida do shape de `src/<domain>/<action>/<subcommand>.mjs`. Para o
> sistema de descoberta/ciclo de vida/triggers, ver
> [`plugins.md`](../sistemas/plugins.md). Este doc é só o **typedef**.

## O que é `[MOLDE]`

O **default export** de um arquivo de subcomando é um objeto com uma função
`run(ctx)` e metadados descritivos. O engine valida esse objeto
(`_engine/validate.mjs → validatePlugin()`) antes de executá-lo; o retorno de
`run` é um item de resultado normalizado e validado
(`validateResultItem()`).

## Typedef do plugin `[MOLDE]`

| Campo | Tipo | Obrigatório? | Valores válidos |
|---|---|---|---|
| `run` | `async (ctx) => Result` | **sim** | função |
| `name` | `string` | não | identificador kebab-case (ex.: `'agent-check-list'`) |
| `description` | `string` | não | texto livre |
| `severity` | `string` | não | `'error' \| 'warn' \| 'info'` |
| `when` | `string[]` | não | subset de triggers do plugin (ex.: `['manual','pre-commit','pre-push']`) |
| `supports_dry_run` | `boolean` | não | `true \| false` |

Campos ausentes são opcionais; campos com tipo errado rejeitam o plugin
(`validatePlugin()` retorna `{ ok, errors }`).

## Typedef do resultado (`run()` retorna) `[MOLDE]`

| Campo | Tipo | Obrigatório? |
|---|---|---|
| `ok` | `boolean` | **sim** |
| `message` | `string \| null` | **sim** |
| `details` | `string[]` | **sim** (pode ser vazio) |
| `fix_hint` | `string \| null` | não |
| `severity` | `string` | não (`'error' \| 'warn' \| 'info'`) |
| `open_questions` | `string[]` | não |

`validateResultItem()` devolve a lista de violações (vazia = ok). Campos
adicionais (ex.: `agents`, `collisions`, `gc`) são livres — o engine os
repassa ao envelope `--json`.

## Typedef do `ctx` (injetado pelo engine) `[MOLDE]`

Construído em `_engine/context.mjs → buildContext()`.

| Campo | Tipo | Fonte |
|---|---|---|
| `log` | `{ info, warn, error, debug, success }` | `makeLogger(jsonMode)` — silencia em `--json` |
| `paths` | `object` | `resolvePaths(root, cfg)` — raízes, workdirs, config |
| `config` | `object` | `loadManageConfig()` — `.senescal/config.json` |
| `args` | `{ positional: string[], flags: object, dryRun: boolean }` | `parseArgs(argv)` (`src/lib/args.mjs` — chave `positional`, singular) |
| `env` | `object` | `process.env` (referência direta) |
| `envSources` | `object` | mapa `{ VAR: 'file:/path/.env' \| 'process' }` — origem vencedora de cada variável |
| `envFiles` | `string[]` | paths absolutos dos .env carregados |

## Exemplo mínimo `[MOLDE]`

```js
// src/<domain>/<action>/<subcommand>.mjs
export default {
  name: 'domain-action-sub',
  description: 'Uma linha do que faz',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    return {
      ok: true,
      message: 'Tudo certo.',
      details: [],
    };
  },
};
```

## Exemplo real (trecho) `[ESPECÍFICO]`

`packages/cli/src/agent/check/list.mjs` — metadados + retorno:

```js
export default {
  name: 'agent-check-list',
  description: 'Lista os agentes ativos (worktrees + branches) e seu estado ...',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    // ...
    if (agents.length === 0 && debris.length === 0) {
      return { ok: true, message: 'Nenhum agente ativo.',
               details: ['Crie um: senescal agent sync start <nome>'],
               agents: [], gc: { items: gcItems, summary: gcSummary } };
    }
    return { ok: true, message, details, agents, collisions,
             gc: { items: gcItems, summary: gcSummary } };
  },
};
```

## Ações válidas `[ESPECÍFICO]`

`VALID_ACTIONS` em `_engine/actions.mjs` — fonte única do roteamento:

```
check | make | sync | run | list | create | guard | phase
```

O dispatch (`bin/senescal.mjs`) mapeia
`senescal <domain> <action> <subcommand>` para
`src/<domain>/<action>/<subcommand>.mjs`. Actions fora desse set não roteiam.

## Fontes canônicas

| Arquivo | Responsabilidade |
|---|---|
| `packages/cli/src/_engine/validate.mjs` | `validatePlugin()`, `validateResultItem()`, `VALID_SEVERITIES` |
| `packages/cli/src/_engine/context.mjs` | `buildContext(args, { jsonMode })` |
| `packages/cli/src/_engine/actions.mjs` | `VALID_ACTIONS` (fonte única) |
| `packages/cli/src/agent/check/list.mjs` | exemplo real de plugin |
| `docs/arquitetura/sistemas/plugins.md` | sistema completo (descoberta, ciclo, triggers) — NÃO reescrito aqui |

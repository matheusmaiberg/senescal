# Sistema de plugins

> **Pergunta canônica:** "Como um plugin nasce, é descoberto, executa e retorna
> resultado?"
>
> Cada comando CLI do senescal (`senescal <domain> <action> <subcommand>`) é
> **um plugin** — um arquivo `.mjs` em `src/<domain>/<action>/<subcommand>.mjs`
> que exporta um objeto com contrato específico. Não há registro manual, não há
> factory tree central: **o arquivo existir é o registro**.
>
> **Replicação:** seções `[MOLDE]` são reutilizáveis por qualquer CLI que adote
> a convenção domain/action/subcommand. Seções `[ESPECÍFICO]` descrevem o
> senescal.
>
> **Relação com outros docs:** este documento foca no **contrato do plugin**
> (o que ele exporta, o que recebe, o que devolve). O roteamento por
> file-system está em
> [`principios/file-system-routing.md`](../principios/file-system-routing.md) e
> no motor em [`camadas/engine.md`](../camadas/engine.md). Princípios de
> arquitetura em
> [`desacoplamento-pragmatico.md`](../../../packages/cli/docs/desacoplamento-pragmatico.md).

---

## 1. O que é `[MOLDE]`

Um **plugin** é a unidade mínima de comando no senescal. É um módulo ESM
(`.mjs`) que exporta um objeto default com, no mínimo, uma função `run(ctx)` e
metadados de descrição (`name`, `description`, `severity`, `when`). O motor
descobre plugins varrendo o filesystem, valida o contrato, monta o contexto e
delega a execução — o plugin devolve um resultado estruturado (`ok`/`warn`/`error`
+ `fix_hint`), e o motor agrega.

A consequência prática: **adicionar um comando novo é criar um arquivo no lugar
certo**. Zero registro em JSON, zero atualização de tabela de roteamento, zero
import em `index.mjs`. O discovery varre, o manifesto cacheia, o motor executa.

---

## 2. Contrato de plugin `[MOLDE]`

O `default export` de um plugin é um objeto. Campos **obrigatórios** e
**opcionais** (validados por
[`_engine/validate.mjs`](../../../packages/cli/src/_engine/validate.mjs)):

| Campo | Tipo | Obrigatório | Descrição |
|---|---|---|---|
| `run` | `async (ctx) => result` | **sim** | Função de execução do plugin. Recebe o contexto, devolve resultado. |
| `name` | `string` | não | Identificador curto (ex.: `'agent-check-list'`). Usado em logs. |
| `description` | `string` | não | Texto livre que aparece em `senescal list`. |
| `severity` | `'error' \| 'warn' \| 'info'` | não | Severidade default do plugin. Valida contra `VALID_SEVERITIES`. |
| `when` | `string[]` | não | Gatilhos em que o plugin roda. Conjunto **aberto** — `validate.mjs` só exige array, sem enum; valores em uso no repo: `'manual'`, `'pre-commit'`, `'pre-push'`, `'post-build'`, `'ci'`, `'pre-deploy'`, `'post-deploy'`. |
| `supports_dry_run` | `boolean` | não | Declara suporte a `--dry-run`. Default `true` para actions `sync`/`run`. |

**Exemplo mínimo** (campos obrigatórios + 1 opcional):

```javascript
// src/<domain>/<action>/<subcommand>.mjs
export default {
  name: 'exemplo-basico',
  description: 'Exemplo mínimo de plugin',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    // ... lógica
    return { ok: true, message: 'tudo certo', details: [] };
  },
};
```

**Validação** — o motor rejeita plugins cujo contrato não passa em
[`validatePlugin()`](../../../packages/cli/src/_engine/validate.mjs):

- `run` não é função → `'falta a função run(ctx)'`
- `severity` fora do enum → `'severity inválida: ... (esperado: error | warn | info)'`
- `when` não é array → `'when deve ser array'`
- `supports_dry_run` não é boolean → `'supports_dry_run deve ser boolean'`

---

## 3. Ciclo de vida `[MOLDE]`

Do `argv` ao resultado agregado:

```
argv ──► discover ──► validate ──► run(ctx) ──► resultado
        │            │            │              │
        │            │            │              └─ { ok, message, details, fix_hint }
        │            │            └─ plugin.run(ctx) com ctx injetado
        │            └─ valida campos obrigatórios (validatePlugin)
        └─ file-system routing: src/<domain>/<action>/<subcommand>.mjs
           (ou manifesto cacheado se mtime permite)
```

**Etapas em detalhe:**

1. **Discover** —
   [`discoverAll()`](../../../packages/cli/src/_engine/discover.mjs) varre
   `src/` em 3 níveis (domain → action → subcommand.mjs). Se o manifesto
   `.plugin-manifest.json` existe e está atualizado (mtime maior que todos os
   plugins listados), usa ele em vez de importar 110+ módulos. Cache-busting
   por `?v=mtimeMs` garante que o `import()` sempre lê a versão mais recente
   do disco.

2. **Validate** —
   [`validatePlugin()`](../../../packages/cli/src/_engine/validate.mjs) confere
   a FORMA do `default export`. Plugin inválido é rejeitado com erros
   estruturados (não mensagem genérica).

3. **Run** — o motor monta o `ctx` (seção 4) e chama `plugin.run(ctx)`. O
   plugin executa sua lógica, acessando o que precisar via ctx (paths, config,
   log, args).

4. **Resultado** — o retorno é normalizado pelo
   [`validateResultItem()`](../../../packages/cli/src/_engine/validate.mjs) e
   agregado pelo orchestrator. Cada item tem `ok: boolean`, `message`,
   `details: string[]`, e opcionalmente `fix_hint` (sugestão de correção).

---

## 4. Contexto de execução (`ctx`) `[MOLDE]`

O `ctx` é a **única interface** entre o engine e os plugins. Construído por
[`_engine/context.mjs`](../../../packages/cli/src/_engine/context.mjs) via
`buildContext(args, opts)`, contém:

| Campo | Tipo | Descrição |
|---|---|---|
| `log` | `{ info, warn, error, debug, success }` | Logger com cores em TTY, texto puro em pipe (agente/CI). |
| `paths` | `object` | Paths canônicos do projeto: `repoRoot`, `distDir`, `configDir`, `docsDir`, etc. Resolvidos por `resolvePaths(root, cfg)`. |
| `config` | `object` | `.senescal/config.json` carregado e mergeado (via `loadManageConfig()`). |
| `args` | `{ positional: string[], flags: object, dryRun: boolean }` | Argumentos parseados após domain/action/subcommand. `parseArgs()` separa flags (`--json`, `--dry-run`, etc.) de `positional` (chave real em `src/lib/args.mjs`, singular). |
| `env` | `object` | `process.env` — acesso direto quando necessário. |
| `envSources` | `object` | Mapa `{ VAR: 'file:/caminho/.env' \| 'process' }` — origem de cada variável carregada. |
| `envFiles` | `string[]` | Paths dos arquivos de ambiente efetivamente lidos. |

**Convenção:** plugins **não** importam `process.env` diretamente quando o valor
pode vir de ctx. O ctx é a fronteira; o plugin é testável e reproduzível.

Exemplo de uso num plugin real:

```javascript
// src/agent/check/list.mjs
async run(ctx) {
  const cfg = agentConfig(ctx);      // lê ctx.config
  const agents = listSessions(ctx);  // lê ctx.paths.repoRoot
  const st = worktreeStatus(ctx, a.path);
  // ...
}
```

---

## 5. Resultado `[MOLDE]`

O retorno de `run(ctx)` é um **objeto** ou **array de objetos** com o
seguinte contrato (validado por `validateResultItem()`):

| Campo | Tipo | Obrigatório | Descrição |
|---|---|---|---|
| `ok` | `boolean` | **sim** | `true` = sucesso; `false` = falha. |
| `message` | `string \| null` | não | Resumo legível do resultado. |
| `details` | `string[]` | **sim** | Linhas de detalhe (lista, tabela formatada, etc.). Array vazio se não houver. |
| `fix_hint` | `string \| null` | não | Sugestão de correção quando `ok: false`. O motor exibe como `Dica: ...`. |
| `severity` | `'error' \| 'warn' \| 'info'` | não | Override da severidade do plugin para este resultado específico. |
| `open_questions` | `string[]` | não | Perguntas bloqueantes (usado por plugins de planejamento). |

**Exemplo de resultado com `fix_hint`:**

```javascript
return {
  ok: false,
  message: '2 variáveis de ambiente faltando',
  details: ['GITHUB_TOKEN não definida', 'CLOUDFLARE_API_TOKEN não definida'],
  fix_hint: 'Rode: senescal setup check tokens',
};
```

O motor agrega múltiplos resultados (quando o orchestrator roda vários checks
de um domain) e decide o status final (`ok`, `warn`, `error`) pela severidade
do pior resultado.

---

## 6. Gatilhos (`when`) `[MOLDE]`

O campo `when` declara **quando** o plugin roda automaticamente. Plugins com
`when: ['manual']` só executam quando o usuário os invoca diretamente
(`senescal <domain> <action> <subcommand>`). Os demais gatilhos são
consumidos por hooks do Claude Code (`.claude/hooks/`) ou pelo CI:

| Gatilho | Quando roda | Consumidor |
|---|---|---|
| `'manual'` | Só quando invocado explicitamente | Usuário / agente |
| `'pre-commit'` | Antes de cada `git commit` | Hook `pre-commit` do pacote (via `core.hooksPath` → path absoluto do `hooks/` do pacote; `senescal setup run hooks`) |
| `'pre-push'` | Antes de cada `git push` | Hook `pre-push` do pacote (via `core.hooksPath`) + rules PreToolUse do entry-point (`hooks/entry-points/run.mjs` + `rules/`) |
| `'post-build'` | Após build do app | Hook `post-build` (ex.: `post-build/api-json.mjs`) |

**Relação com hooks:** plugins `when: ['manual']` não são interceptados por
hooks — eles rodam quando chamados. Plugins com gatilhos automáticos são
descobertos pelo motor e invocados pelos hooks correspondentes. O
As rules PreToolUse do Claude Code (entry-point `hooks/entry-points/run.mjs`
+ `rules/`, ex.: `senescal-lock`) bloqueiam comandos git/gh crus e
redirecionam para plugins do senescal — a barreira é no **verbo**, não no
plugin.

**Exemplo real** (plugin com gatilho automático):

```javascript
// src/content/check/frontmatter.mjs
export default {
  name: 'content-check-frontmatter',
  description: 'Valida frontmatter de arquivos .mdx',
  severity: 'error',
  when: ['pre-push'],   // roda automaticamente antes do push
  async run(ctx) { /* ... */ },
};
```

---

## 7. Manifesto (`[ESPECÍFICO — senescal]`)

O arquivo `.plugin-manifest.json` (na raiz de `packages/cli/`) é a saída
**materializada** do discovery — gerado por
`packages/cli/scripts/generate-plugin-manifest.mjs` (executado no
`postinstall`; o discovery só o lê/invalida, e `tools/check/plugins.mjs`
apenas valida contratos, não gera manifesto). Cada entrada tem `domain`, `action`,
`subcommand`, `pluginPath` — todos **derivados do caminho** do arquivo, não
declarados no plugin:

```json
{
  "schema_version": 1,
  "generated_at": "2026-07-30T07:33:17.535Z",
  "plugins": [
    {
      "domain": "agent",
      "action": "check",
      "subcommand": "list",
      "description": "Lista os agentes ativos...",
      "severity": "warn",
      "when": ["manual"],
      "pluginPath": "src/agent/check/list.mjs",
      "mtimeMs": 1784474861432.5754
    }
  ]
}
```

**Função:** evitar importar 110+ módulos a cada invocação do CLI. O discovery
tenta carregar o manifesto primeiro; se o mtime do manifesto for maior que o
mtime de todos os plugins listados, usa os metadados cacheados. Qualquer
alteração num plugin invalida o manifesto (o discovery re-varre do disco;
a regeneração do arquivo é o script de postinstall acima, não o discovery).

**`pluginPath` é derivado, não declarado:** o plugin não sabe em que domain ou
action está — o discovery infere do caminho `src/<domain>/<action>/<subcommand>.mjs`.
Isto elimina duplicação e drift: mover o arquivo muda o roteamento
automaticamente.

---

## 8. Exemplos reais `[ESPECÍFICO — senescal]`

### 8.1 `agent/check/list.mjs` — plugin read-only com ctx rico

```javascript
// (trecho) src/agent/check/list.mjs
export default {
  name: 'agent-check-list',
  description: 'Lista os agentes ativos (worktrees + branches) e seu estado...',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const cfg = agentConfig(ctx);
    const assignments = resolveAssignments(ctx);
    const agents = listSessions(ctx).map((a) => {
      const st = worktreeStatus(ctx, a.path);
      const ab = aheadBehind(ctx, a.branch, a.base);
      return { ...a, dirty: !st.clean, ahead: ab.ahead, behind: ab.behind };
    });
    return {
      ok: true,
      message: `${agents.length} agente(s) ativo(s)`,
      details: agents.map(formatAgent),
      agents,
    };
  },
};
```

**O que ilustra:** plugin read-only que usa `ctx.config`, `ctx.paths`, e
helpers de domínio. Retorna `ok: true` com lista formatada em `details`.

### 8.2 `github/check/context.mjs` — plugin com agregação e formatação

```javascript
// (trecho) src/github/check/context.mjs
export default {
  name: 'github-check-context',
  description: 'Contexto da sessão de trabalho',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const branch = getCurrentBranch(ctx.paths.repoRoot);
    const pr = await getOpenPr(ctx);
    const reviews = await classifyReviews(ctx);
    const milestones = await listMilestonesAsync(ctx);
    const active = getActiveMilestone(milestones);
    return {
      ok: true,
      message: `Branch: ${branch}${pr ? ` · PR #${pr.number}` : ''}`,
      details: [
        formatBranch(branch),
        formatPr(pr),
        formatReviews(reviews),
        formatMilestones(milestones, active),
      ],
    };
  },
};
```

**O que ilustra:** plugin que agrega múltiplas fontes (git local + GitHub API)
e devolve um resumo formatado. O `ctx.paths.repoRoot` é usado para invocar
`git`; o `ctx.config` proveria tokens se necessário.

---

## 9. Como adicionar um plugin novo `[MOLDE]`

**Passo a passo:**

1. **Escolha o caminho** — decida domain, action e subcommand:
   `src/<domain>/<action>/<subcommand>.mjs`. A action deve ser uma das
   [`VALID_ACTIONS`](../../../packages/cli/src/_engine/actions.mjs):
   `check`, `make`, `sync`, `run`, `list`, `create`, `guard`, `phase` (8 no total).

2. **Crie o arquivo** — exporte um objeto default com pelo menos `run(ctx)`:

   ```javascript
   // src/<domain>/<action>/<subcommand>.mjs
   export default {
     name: '<domain>-<action>-<subcommand>',
     description: 'O que este plugin faz (aparece em senescal list)',
     severity: 'warn',       // 'error' | 'warn' | 'info'
     when: ['manual'],       // gatilhos

     async run(ctx) {
       // sua lógica aqui
       return { ok: true, message: 'resultado', details: [] };
     },
   };
   ```

3. **Teste** — rode `senescal <domain> <action> <subcommand>`. O discovery
   varre, encontra o arquivo, importa, valida e executa. Se o contrato estiver
   errado, o motor rejeita com mensagem estruturada (ex.: `'falta a função
   run(ctx)'`).

4. **Liste** — `senescal list` (ou `senescal list <domain>`) deve mostrar o
   novo plugin com a descrição.

**Zero registro manual.** Não há JSON para atualizar, não há tabela de
roteamento, não há `index.mjs` para importar. O arquivo existir é o registro.

**Convenções:**

- **Action `check`** → read-only (não modifica estado).
- **Action `sync`** → sincroniza estado (push, merge, deploy). Declara
  `supports_dry_run: true` se suportar `--dry-run`.
- **Action `make`** → cria artefato (issue, spec, milestone).
- **Action `run`** → executa processo (build, dev, test).
- **Action `list`** → enumera (plugins, agentes, milestones).

---

## 10. Como isso se replica `[MOLDE]`

Para adaptar o sistema de plugins a outro repositório:

1. **Mantenha a convenção de 3 níveis** — `src/<domain>/<action>/<subcommand>.mjs`.
   O discovery pressupõe exatamente 3 níveis de diretório; files soltos fora
   disso não são plugins.

2. **Mantenha o contrato mínimo** — `run(ctx)` obrigatório; `name`,
   `description`, `severity`, `when` opcionais mas recomendados. A validação
   em `validate.mjs` é a fonte única do que é aceito.

3. **Mantenha o manifesto como cache** — o `.plugin-manifest.json` é um
   detalhe de performance (evita importar centenas de módulos). Se o repo for
   pequeno (<20 plugins), o manifesto é opcional — o discovery varre direto.

4. **Mantenha o `ctx` como única interface** — plugins não devem importar
   módulos do engine diretamente. Tudo que precisam vem via ctx (paths, config,
   log, args). Isto torna os plugins testáveis e portáveis.

5. **Ações válidas são um set fechado** — [`VALID_ACTIONS`](../../../packages/cli/src/_engine/actions.mjs)
   é a fonte única. Adicionar uma action nova exige atualizar o set + criar a
   pasta correspondente em `src/`.

6. **Gatilhos (`when`) são extensíveis** — o campo é um array de strings; o
   motor não valida contra um enum fechado. Novos gatilhos podem ser
   adicionados conforme hooks novos forem criados (ex.: `'post-deploy'`,
   `'pre-release'`).

---

## 11. Invariantes (o que NUNCA mudar)

| Invariante | Motivo |
|---|---|
| O arquivo existir é o registro | Zero factory tree; zero registro manual |
| `run(ctx)` é a única interface | Plugin testável; engine substituível |
| `pluginPath` é derivado do caminho | Mover o arquivo muda o roteamento automaticamente |
| `ctx` é a única fonte de paths/config | Plugin não conhece a estrutura do host |
| `VALID_ACTIONS` é fonte única | Adicionar action é decisão explícita, não acidental |
| Manifesto é cache, não fonte de verdade | Plugin novo aparece sem regenerar manifesto manualmente |

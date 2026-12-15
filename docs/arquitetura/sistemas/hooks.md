# Sistema de Hooks

> **Pergunta canônica:** "Como hooks são registrados, disparados e como o
> fail-open funciona?"
>
> Hooks do senescal são scripts `.mjs` que o Claude Code executa em eventos
> específicos da sessão (SessionStart, PreToolUse, PostToolUse, SessionEnd).
> Eles são provisionados pelo CLI a partir de templates versionados e seguem a
> invariante **fail-open**: um hook com bug nunca pode bloquear trabalho
> legítimo — só nega quando há sinais explícitos de violação.
>
> **Arquitetura modular (pós-PR #400):** a engine é **config-driven** — um
> `config.json` declara as rules habilitadas, cada rule é um arquivo isolado em
> `rules/` que compõe `conditions/` (predicados) e `actions/` (decisões).
> Adicionar uma regra nova não exige tocar na engine nem no entry-point.
>
> **Replicação:** as seções `[MOLDE]` são reutilizáveis por outros repos que
> adotarem a convenção. As `[ESPECÍFICO]` descrevem o senescal — outros
> repos as reescrevem com os próprios hooks/caminhos.

---

## 1. O que é `[MOLDE]`

Um **hook** é um script Node ESM (`.mjs`) registrado no `settings.json` do
Claude Code e disparado automaticamente pelo harness em eventos do ciclo de
vida da sessão. O script lê um payload JSON via stdin, toma uma decisão pura,
e pode:

- **Bloquear** uma ferramenta (PreToolUse → `permissionDecision: 'deny'`)
- **Injetar contexto** (SessionStart/PostToolUse → `additionalContext`)
- **Registrar efeitos colaterais** (log, cleanup de sessão)

O valor do sistema está em tornar **determinísticas** proteções que, de outro
modo, dependeriam do modelo "lembrar" a regra a cada turno. Um hook não
"pede" — ele **bloqueia** via harness. A decisão é auditable, reproduzível e
independente do contexto da conversa.

---

## 2. Registry de hooks `[MOLDE]`

Dois diretórios, cada um com dono claro:

| Diretório | Dono | Versionado? | Função |
|---|---|---|---|
| `packages/cli/templates/claude/hooks/` | Templates do CLI | Sim (git) | Fonte canônica dos hooks |
| `.claude/hooks/` | Projeto provisionado | Não (gitignored parcialmente) | Cópia ativa que o harness executa |

### Como a instalação funciona

O comando `senescal setup run claude` (plugin em
`packages/cli/src/setup/run/claude.mjs`):

1. **Copia** cada `.mjs` de `templates/claude/hooks/` para `.claude/hooks/`,
   substituindo tokens `{{REPO}}`, `{{OWNER}}`, `{{REPO_NAME}}`,
   `{{SENESCAL_VERSION}}`.
2. **Mergeia** o fragmento `templates/claude/settings.snippet.json` no
   `.claude/settings.json` do projeto — só adiciona blocos cujo `command`
   ainda não exista naquele evento (idempotente, sem clobberar hooks
   existentes).
3. **Avisa** se o `senescal` não está no PATH (hooks invocam o CLI via
   `spawnSync` com `shell: true` — sem isso, rodam mudos em fail-open).

O default do setup é **sobrescrever** (força real, útil após atualização do
CLI); `--preserve-existing` pula arquivos já presentes.

---

## 3. Eventos suportados `[MOLDE]`

O Claude Code dispara hooks em quatro eventos. Cada entrada no
`settings.snippet.json` tem `matcher` (quando dispara) e `command` (o que
roda):

| Evento | Matcher | Quando dispara | Efeito típico |
|---|---|---|---|
| `SessionStart` | (nenhum) | Abertura de sessão, `/clear`, `/compact` | Injeta contexto (identidade, estado, inbox) |
| `PreToolUse` | `Bash` | Antes de toda execução do Bash tool | Bloqueia comandos arriscados |
| `PostToolUse` | `Bash` | Depois de toda execução do Bash tool | Injeta hints (ex.: fronteira de contexto) |
| `SessionEnd` | (nenhum) | Fim real da sessão (`/clear`, logout, fechar) | Limpa registro de identidade |

**Timeout**: cada hook tem `timeout` em segundos no snippet (10–25s). Se
exceder, o harness mata o processo e segue (fail-open por timeout).

---

## 4. Fail-open `[MOLDE]`

**Invariante:** um hook com bug nunca bloqueia trabalho legítimo. Toda decisão
de bloqueio exige **sinais explícitos** de violação; qualquer erro no caminho
de decisão degrada para "permite" silencioso.

### Como garantir (3 camadas)

**Camada 1 — Entry-point (`entry-points/run.mjs`):**

```javascript
try {
  await run([event]);
} catch {
  // fail-open: engine quebrou → permite
}
process.exit(0);
```

**Camada 2 — Engine (`engine/runner.mjs`):** cada rule roda dentro de
`try/catch` próprio; regra quebrada é pulada, não propaga.

**Camada 3 — Rule:** cada `matches`/`execute` deve ser puro e defensivo.
Condições externas (spawns, leituras de arquivo) usam fail-open interno.

### Regras

1. **`try/catch` em 3 níveis** engole qualquer erro — `exit(0)` sempre.
2. **`deny()` só com sinais explícitos** — árvore suja + comando risky,
   persona errada + comando sensível, manager proibido. Nunca heurística.
3. **Timeout do harness** — se o hook trava, o Claude Code segue (fail-open
   por timeout).
4. **Degrade gracioso de spawns** — `senescal agent check session --json`
   falhou? `null` → permite. Sem fetch, sem bloqueio.

---

## 5. Arquitetura modular `[ESPECÍFICO — senescal]`

> Introduzida no PR #400 (`refactor/issue-hooks-modular`), substituindo os
> hooks monolíticos (`pretool-guard.mjs`, `session-guard.mjs`, etc.) por um
> engine config-driven com rules compostas.

### 5.1 Diretórios

```
.claude/hooks/
├── entry-points/
│   └── run.mjs                 # Entry universal (evento via argv)
├── engine/
│   ├── runner.mjs              # Dispatch: stdin → rules → JSON output
│   └── config-loader.mjs       # Carrega config + overrides
├── config.json                 # Declaração de rules (enabled, priority, params)
├── rules/                      # Cada rule é um arquivo isolado
│   ├── persona-guard.mjs
│   ├── senescal-lock.mjs
│   ├── package-manager.mjs
│   ├── dirty-tree.mjs
│   ├── protected-branch.mjs
│   ├── clear-hint.mjs
│   ├── gh-scopes.mjs
│   ├── session-identity.mjs
│   ├── session-rehydrate.mjs
│   ├── session-cleanup.mjs
│   ├── master-write-guard.mjs
│   ├── issue-state-check.mjs
│   └── release-notes.mjs
├── conditions/                 # Predicados puros reutilizáveis
│   ├── command-matches.mjs
│   ├── git-state.mjs
│   ├── session-identity.mjs
│   ├── session-state.mjs
│   └── work-pending.mjs
├── actions/                    # Ações puras (decisões)
│   ├── deny.mjs
│   ├── hint.mjs
│   ├── log.mjs
│   └── terminal-title.mjs
└── lib/                        # Helpers compartilhados
    ├── command-verbs.mjs
    └── sensitive-commands.mjs
```

### 5.2 Engine (`engine/runner.mjs`)

Responsabilidade ÚNICA:

1. Lê stdin (payload do Claude Code)
2. Carrega config + regras habilitadas para o evento
3. Executa regras em ordem de prioridade (maior primeiro)
4. Devolve o output JSON da primeira regra que produzir resultado (first-match)
5. Se nenhuma regra casar → silencioso (exit 0, sem output)

**Output modes:**

- **`first-match`** (default para PreToolUse/PostToolUse): primeira rule que
  produce output NON-NULL ganha. Deny prioritário por construção (prioridades
  altas).
- **`combine`** (SessionStart/SessionEnd): múltiplas rules podem produzir
  hints; o engine concatena os `additionalContext` numa única mensagem.

**Cache:** `loadRules` é cacheado por 30s (TTL module-level) — evita re-importar
e re-parsear os arquivos a cada PreToolUse.

### 5.3 Config (`config.json`)

Declaração central das rules. Cada rule tem:

- `enabled` — liga/desliga (kill-switch)
- `priority` — ordem de execução (maior roda primeiro)
- Parâmetros específicos (ex.: `allowed`, `exceptions`, `branches`)

```json
{
  "version": 1,
  "defaults": { "failOpen": true, "timeout": 15000 },
  "rules": {
    "senescal-lock": {
      "enabled": true,
      "priority": 100,
      "message": "Fluxo travado no senescal: ..."
    },
    "package-manager": {
      "enabled": true,
      "priority": 90,
      "allowed": ["pnpm"],
      "exceptions": ["-g", "--global", "publish"],
      "readOnlyPrefixes": ["view", "info", "ping"]
    }
  }
}
```

**Overrides por máquina:** `.senescal/hooks-overrides.json` (local, não
versionado por padrão) é mergeado por cima do config canônico — útil para
ajustes locais sem tocar no arquivo commitado. Fonte:
`engine/config-loader.mjs` → `mergeConfigs()`; semântica completa em `9.5.1`.

### 5.4 Contrato de uma rule

Toda rule em `rules/<name>.mjs` deve exportar:

```javascript
export const meta = {
  name: '<nome>',                   // bate com a chave em config.json
  events: ['PreToolUse'],           // eventos que a rule suporta
  priority: 100,                    // maior = roda primeiro
  outputMode: 'first-match',        // opcional; default 'first-match'
};

export function matches(input, ctx) { /* ... */ return true/false; }
export function execute(input, ctx) { /* ... */ return object/null; }
```

**`ctx`** é `{ ...config, rule: ruleConfig, cwd }` — a rule recebe o config
global + seu próprio bloco de config + o cwd do payload.

**Pure functions:** `matches` e `execute` devem ser o mais puros possível —
facilita testes e reasoning. Side-effects (log, spawn) ficam no `execute` e
são best-effort (fail-open interno).

### 5.5 Conditions (predicados reutilizáveis)

| Arquivo | Responsabilidade |
|---|---|
| `command-matches.mjs` | Tokenização, detecção de comandos (`isSenescalInvocation`, `parseCommand`, `isGitSubcommand`, `isGhSubcommand`, `shortFlagChars`, `isGitTargetingOtherTree`) |
| `git-state.mjs` | Estado git local (`currentBranch`, `mainWorktreePath`, etc.) |
| `session-state.mjs` | Estado da sessão via `senescal agent check session` (`checkSessionFast`, `checkSessionFull`, `isMainWorktree`, `isDirty`, `isOnProtected`, `isBehind`) |
| `session-identity.mjs` | Identidade da sessão (`resolveSessionPersona`) |
| `work-pending.mjs` | Trabalho pendente (`hasPendingWork` — PRs abertos + branches ahead) |

**Cache de `checkSessionFast`:** TTL 5s module-level — evita spawn duplicado
quando dirty-tree e protected-branch disparam no mesmo PreToolUse.

### 5.6 Actions (decisões puras)

| Arquivo | Output |
|---|---|
| `deny.mjs` | `{ permissionDecision: 'deny', permissionDecisionReason }` (PreToolUse) |
| `hint.mjs` | `{ additionalContext }` (SessionStart/PostToolUse) |
| `log.mjs` | Append best-effort em arquivo (ex.: `.senescal/git-gh-cru.log`) |
| `terminal-title.mjs` | Escape OSC 0 (título da tab) |

Actions são puras e isoladas — `log.mjs` em particular engole qualquer erro
para não transformar um deny em allow acidental.

---

## 6. Rules canônicas `[ESPECÍFICO — senescal]`

Tabela das rules atuais, ordenadas por prioridade:

| Rule | Evento | Priority | Responsabilidade |
|---|---|---|---|
| `persona-guard` | PreToolUse | 200 | Bloqueia comandos sensíveis (sync done, agent finish/merge, gh pr merge) quando persona ≠ orquestrador |
| `issue-state-check` | PreToolUse | 160 | Bloqueia `sync start <N>` / `sync state <N>` se a issue #N está CLOSED |
| `senescal-lock` | PreToolUse | 100 | Trava 5 verbos cru (`pr create`, `pr merge`, `issue create`, `push`, `worktree add`) + log determinístico |
| `package-manager` | PreToolUse | 90 | Bloqueia npm/yarn/bun/npx (repo usa pnpm); exceções: `-g`, `publish`, `npm view` |
| `master-write-guard` | PreToolUse | 85 | Bloqueia Write/Edit/MultiEdit/NotebookEdit no dir principal — escrita só em worktree isolada (config.json + header da rule) |
| `dirty-tree` | PreToolUse | 80 | Bloqueia sync/reescrita (stash/pull/merge/rebase/checkout/switch) em árvore suja no dir principal |
| `protected-branch` | PreToolUse | 70 | Bloqueia início de trabalho (commit, checkout -b, switch -c) em branch protegida / behind / não detached |
| `clear-hint` | PostToolUse | 50 | Após `sync done` bem-sucedido, sugere `/clear` (fronteira de contexto) |
| `session-rehydrate` | SessionStart | 30 | Re-injeta estado após `/clear`/`/compact` (branch, roster, fila global) + anuncia recursos novos |
| `session-identity` | SessionStart | 20 | Registra identidade da sessão no registry de personas |
| `session-cleanup` | SessionEnd | 10 | Remove sessão do registry (libera persona) |
| `gh-scopes` | SessionStart | 10 | Avisa scopes faltando no `gh auth` |
| `release-notes` | SessionStart | 10 | Avisa nova versão do senescal (priority do `meta` em `rules/release-notes.mjs`) |

### Prioridades — convenção

- **200+** — gates de autoridade (persona, identidade)
- **100–199** — denies de fluxo (lock, invariantes repo)
- **70–99** — denies de estado (árvore, branch)
- **30–69** — hints de contexto (rehydrate, nudges)
- **1–29** — setup/cleanup (identity, scopes, stats)

### Regra do alvo `-C`

`git -C <path>` cujo alvo resolve FORA do cwd é ignorado pelas rules de
estado (dirty-tree, protected-branch) — a operação age em outra árvore, cujo
dono é outro agente. Implementado em `isGitTargetingOtherTree()` (condition).

---

## 7. Lib interna `[ESPECÍFICO — senescal]`

### 7.1 `lib/command-verbs.mjs`

Tokenizador compartilhado entre todos os hooks. Resolve o problema de falsos
positivos: literal entre aspas (`git commit -m "gh pr merge"`) nunca dispara
porque aspas são mascaradas ANTES de segmentar.

**Funções principais:**

| Função | Entrada | Saída |
|---|---|---|
| `maskQuotes(cmd)` | string cru | string com conteúdo entre aspas substituído por espaços (preserva índices) |
| `commandSegments(cmd)` | string cru | `string[]` — segmentos divididos por `;`, `|`, `&`, `()`, newline |
| `parseCommand(cmd)` | string cru | `{ cmd, sub, gitDirTarget, words, raw }[]` |
| `invokesSenescal(cmd)` | string cru | `boolean` — detecta `senescal`, `node …/senescal.mjs`, `pnpm exec/dlx senescal` |
| `observesRawGitGh(cmd)` | string cru | `boolean` — detecta `git` ou `gh` real (fora de aspas) |
| `isSenescalInvocation(cmd, req, opts)` | string + args | `boolean` — detecta `senescal <args>` real (sem `--help`/`--dry-run`) |
| `nextWordAfterSub(seg)` | segmento | token após o subcomando (ex.: `add` em `git worktree add`) |

**Heredocs:** `heredocSpans(cmd)` detecta `<<EOF`, `<<-EOF`, `<<'EOF'`,
`<<"EOF"`, `<<\EOF` e mascara o corpo (heredocs empilhados suportados).
Sem fechamento → mascara até o fim (conservador).

**Regra do alvo `-C`:** `segmentVerb()` captura `gitDirTarget` de `-C <path>`
e `--git-dir=<path>`. Rules de estado usam isso para ignorar gates quando o
alvo resolve fora do cwd.

### 7.2 `lib/sensitive-commands.mjs`

Tabela canônica de comandos sensíveis × persona-exigida:

```javascript
export const RULES_PERSONA = {
  githubSyncDone:  { command: 'senescal github sync done',  requiredPersona: 'orquestrador' },
  agentSyncFinish: { command: 'senescal agent sync finish', requiredPersona: 'orquestrador' },
  agentSyncMerge:  { command: 'senescal agent sync merge',  requiredPersona: 'orquestrador' },
  ghPrMerge:       { command: 'gh pr merge',                  requiredPersona: 'orquestrador' },
};

export const NON_EXEC_FLAGS = ['--help', '-h', '--dry-run'];
```

`decideSensitiveCommand(cmd)` devolve a regra casada ou `null`. Usa o
tokenizador compartilhado — literais entre aspas nunca disparam. Para
`gh pr merge`, detecta por **adjacência** nos `words` (não posição fixa),
cobrindo flags globais antes do subcomando (`gh -R owner/repo pr merge`).

**Bypasses conhecidos e aceitos:** `sh -c "…"`, `eval …`, prefixo de env
(`FOO=1 senescal …`), `command senescal`, caminho absoluto do binário.
Todos derivam da decisão de design do tokenizador ("não reinventamos um
shell completo"). O guard bloqueia o caminho óbvio; a autoridade real é o
review + registry auditável.

---

## 8. Relação com plugins `when:` `[MOLDE]`

Hooks e plugins `when:` são coisas diferentes, embora ambos sejam gatilhos:

| | Hooks do Claude Code | Plugins `when:` do senescal |
|---|---|---|
| **Quem dispara** | Harness do Claude Code (eventos de sessão) | CLI `senescal` (comandos manuais ou automáticos) |
| **Onde vivem** | `.claude/hooks/` (provisionados) | `src/<domain>/<action>/<subcommand>.mjs` |
| **Formato** | Rules modulares (engine config-driven) | Plugin com `export default { run(ctx) }` |
| **Gatilhos** | `SessionStart`, `PreToolUse`, `PostToolUse`, `SessionEnd` | `['manual']`, `['pre-commit']`, `['pre-push']`, `['post-build']`, `['ci']`, `['pre-deploy']`, `['post-deploy']` (conjunto aberto — `validate.mjs` só exige array) |
| **Efeito** | Bloqueio/injeção de contexto no harness | Check/validation no pipeline do CLI |

**Integração:** rules podem **invocar** plugins `when:` via `senescal`.
Exemplo: `session-rehydrate` chama `senescal github check context --json`,
que por sua vez roda plugins internos. O plugin é read-only; a rule decide
bloquear ou não.

**Gatilhos automáticos:** plugins com `when: ['pre-commit']`, `when: ['pre-push']`
ou `when: ['post-build']` são executados pelos **git hooks do pacote**,
wirados via `core.hooksPath` → path absoluto do diretório `hooks/` do pacote
(`senescal setup run hooks`) — **não** `.git/hooks/`. São camadas
independentes: git hooks (core.hooksPath) → plugins senescal; Claude Code →
hooks `.claude/hooks/`.

---

## 9. Como adicionar uma rule nova `[MOLDE]`

Passo a passo para adicionar uma rule ao sistema modular:

### 9.1 Crie o arquivo da rule

Crie `packages/cli/templates/claude/hooks/rules/<nome>.mjs`:

```javascript
/**
 * rules/<nome>.mjs — <Evento> (priority: <N>).
 *
 * Responsabilidade: ...
 */

import { deny } from '../actions/deny.mjs';
// ou: import { hint } from '../actions/hint.mjs';
// import { isSenescalInvocation } from '../conditions/command-matches.mjs';

export const meta = {
  name: '<nome>',
  events: ['PreToolUse'],  // ou SessionStart/PostToolUse/SessionEnd
  priority: 100,           // maior = roda primeiro
};

export function matches(input, { rule }) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  // ... predicado puro ...
  return true;
}

export function execute(input, { rule }) {
  const cmd = String(input.tool_input?.command || '');
  // ... decisão pura ...
  return deny('mensagem específica');
}
```

**Regras da rule:**

1. **`meta` obrigatório** — `name` bate com a chave em `config.json`, `events`
   é array de eventos suportados.
2. **Pure functions** — `matches` e `execute` devem ser o mais puros possível.
3. **Reutilize conditions** — se precisa tokenizar, importe de
   `conditions/command-matches.mjs`. Não reimplemente.
4. **Reutilize actions** — `deny()`, `hint()`, `log()` são as decisões canônicas.
5. **Fail-open interno** — qualquer spawn/leitura deve degradar pra `null`/`false`.

### 9.2 Registre no config

Edite `packages/cli/templates/claude/hooks/config.json`:

```json
{
  "rules": {
    "<nome>": {
      "enabled": true,
      "priority": 100,
      "message": "mensagem customizada (opcional)"
    }
  }
}
```

**O entry-point NÃO precisa de mudança** — o engine descobre rules
automaticamente por file-system routing (todo `.mjs` em `rules/` com `meta`
válido é candidate).

### 9.3 Re-provisione

Rode `senescal setup run claude` (default sobrescreve; `--preserve-existing`
pula) para copiar a rule nova e o config atualizado para os projetos que usam
o senescal.

### 9.4 Teste

Crie `packages/cli/test/hooks-<nome>.test.mjs` importando as funções puras:

```javascript
import { decide } from '../templates/claude/hooks/rules/<nome>.mjs';
import assert from 'node:assert';
import { test } from 'node:test';

test('permite comando legítimo', () => {
  assert.strictEqual(decide('comando-permitido'), null);
});

test('bloqueia comando arriscado', () => {
  assert.deepStrictEqual(decide('comando-bloqueado'), { use: '...' });
});
```

Rode com `cd packages/cli && node --test test/hooks-<nome>.test.mjs`.

### 9.5 Customização para multi-projetos `[MOLDE]`

O sistema suporta customização por projeto consumidor sem fork do template e
sem tocar nos arquivos provisionados (que o `senescal setup run claude` pode
sobrescrever). São dois mecanismos complementares: **overrides** (config,
`9.5.1`) para desligar/ajustar rules existentes, e **rules-custom** (código,
`9.5.2`) para rules novas ou substitutas do projeto.

#### 9.5.1 Overrides via `.senescal/hooks-overrides.json`

**Onde:** na raiz do projeto consumidor: `.senescal/hooks-overrides.json`.
O loader resolve o path como `HOOKS_DIR/../../.senescal/hooks-overrides.json`
(`engine/config-loader.mjs:68`) — dois níveis acima de `.claude/hooks/` (a
cópia provisionada) — e lê o `config.json` canônico de
`.claude/hooks/config.json` (`:67`). Copie o exemplo provisionado
`.claude/hooks/hooks-overrides.example.json` (template:
`packages/cli/templates/claude/hooks/hooks-overrides.example.json`) para esse
path e edite. JSON não aceita comentários (`//`): o loader faz `JSON.parse`
(`:34`) e comentário vira erro de parse silencioso (ver fail-open abaixo).

**Gitignore:** o arquivo **não** está ignorado por padrão — nem neste repo
(`.gitignore` lista outros `.senescal/*`, mas não este) nem no template.
Adicione a linha `.senescal/hooks-overrides.json` ao `.gitignore` do projeto
consumidor se não quiser versionar o override local.

**Precedência/merge real** (`mergeConfigs`, `engine/config-loader.mjs:48-59`),
conferido contra o código:

- Arquivo ausente ou JSON inválido → `safeReadJson` devolve `null`
  (`:32-38`) e o override é ignorado (fail-open por leitura, `:66-70`).
- Chaves de topo diferentes de `rules` **substituem inteiras**
  (`out[key] = val`, `:55`) — ex.: um `defaults` parcial perde os demais
  campos do `defaults` base, em vez de mesclar campo a campo.
- `rules` é mergeada **por nome de rule, com substituição do objeto inteiro**
  (`out.rules = { ...base.rules, ...val }`, `:53`): NÃO é deep-merge campo a
  campo. Campos omitidos no override (`enabled`, `message`, parâmetros)
  somem da config efetiva — repita no override tudo o que quer manter.
  Arrays substituem (não concatenam), como consequência direta.
- Rule citada no override mas inexistente no `config.json` base é
  **adicionada** à config (`:53`) sem erro — mas fica inerte enquanto não
  houver um arquivo de rule com `meta.name` correspondente (o runner
  descobre rules por arquivo, `engine/runner.mjs:77-97`).

Exemplo (idêntico ao `hooks-overrides.example.json`; nome conferido contra
o `config.json` atual) — só a entrada plenamente efetiva hoje:

```json
{
  "rules": {
    "issue-state-check": { "enabled": false }
  }
}
```

**Por que o exemplo tem só essa entrada** — o loader grava na config o que
estiver no arquivo, mas quem consome é a rule/runner, e nem todos os campos
são lidos. As candidatas naturais a `branches`/`priority` **não** entram no
exemplo porque são inertes hoje (e copiá-las ainda teria efeito colateral):

| Entrada | Efeito real |
|---|---|
| `issue-state-check: { enabled: false }` | Desabilita a rule: o runner pula rule com `enabled === false` (`engine/runner.mjs:84-85`). É o caso de uso principal — ex.: projeto sem GitHub. |
| `protected-branch: { branches: [...] }` (**não** incluída no exemplo) | Hoje **inerte**: a rule não lê `config.branches` (`rules/protected-branch.mjs:65` usa só `cwd`; o sinal vem de `isOnProtected`, `conditions/session-state.mjs:85-87`, calculado sobre lista hardcoded `PROTECTED` em `src/agent/check/session.mjs:69`). E como o objeto substitui inteiro, `enabled`/`priority`/`message` do base somem da config (a rule ignora `message`; só o `enabled` ausente trata-se como ligado). |
| `senescal-lock: { priority: 150 }` (**não** incluída no exemplo) | Hoje **inerte para ordenação**: o runner ordena por `meta.priority ?? config.priority` (`engine/runner.mjs:105`) e toda rule canônica declara `meta.priority` (`senescal-lock` = 100, `rules/senescal-lock.mjs:46-50`) — o `meta` vence o config. E copiar essa entrada ainda perderia a `message` longa do base no `config.json` (substituição inteira do objeto, `:53` do loader), caindo no fallback de mensagem da rule (`rules/senescal-lock.mjs:297-298`) — sem nenhum ganho de ordenação. `priority` de config só tem efeito em rule **sem** `meta.priority` (ex.: custom em `rules-custom/`). |

Regra prática: antes de escrever um override, leia o arquivo da rule —
confirme se ela lê o campo (params via `rule`, `enabled`) e se não há
`meta.priority` quando a intenção é reordenar. Desabilitar via override:
`enabled: false` é consultado **por `meta.name`**
(`engine/runner.mjs:84-85`), de forma idêntica para `rules-custom/` e
`rules/` — desliga a rule inteira, tenha counterpart em `rules/` (mesmo
nome, substituída por custom) ou não; nesse gate o `seenNames` do dedup é
irrelevante, porque as duas caem no mesmo `continue`.

#### 9.5.2 Rules customizadas via `.claude/hooks/rules-custom/`

Crie `.claude/hooks/rules-custom/<nome>.mjs` no projeto consumidor (não vem
do template — o setup não o provisiona; é mantido pelo projeto). O runner
carrega, nesta ordem, `rules-custom/` depois `rules/`
(`engine/runner.mjs:37-40`); diretório ausente é ignorado (fail-open,
`:71-75`). Havendo `meta.name` igual nos dois diretórios, o runner distingue
dois tipos de gate, **antes** do dedup (`:88-90`, dedup `:67`):

- **Gates por-arquivo** — `meta` inválido (`:80`), `events` sem interseção
  com o evento atual (`:82`), `matches`/`execute` não-função (`:86`) e
  import quebrado (catch `:98-100`): custom reprovada num desses **não**
  marca `seenNames`, então a canônica de `rules/` carrega (fallback de fato).
- **Gate `enabled`** — consultado por nome (`:84-85`): `enabled: false`
  desliga a custom **e** a canônica de mesmo `meta.name` (as duas caem no
  `continue`); não é fallback para a canônica.

Passando a custom em todos os gates, ela entra em `seenNames` e a canônica
é pulada no dedup — a custom substitui. Esqueleto mínimo — contrato completo
em `9.6`:

```javascript
export const meta = { name: 'minha-rule', events: ['PreToolUse'] };
export function matches(input, ctx) { /* predicado puro */ return false; }
export function execute(input, ctx) { /* deny/hint ou null */ return null; }
```

Rule custom sem entrada no config roda com `ruleConfig || {}` e só é pulada
com `enabled === false` explícito (`engine/runner.mjs:84-85`, `:96`).
Desligar de vez é `enabled: false` no override (`9.5.1`, via `meta.name`):
por ser consultado por nome, desliga a custom **e** a canônica counterpart
de mesmo `meta.name`. Remover/renomear o arquivo custom faz o oposto —
a canônica de `rules/` volta a rodar.

#### 9.5.3 Quando NÃO usar override

- **Comportamento novo vale para todos:** mudança no template (rule, engine,
  `config.json` canônico) — issue/PR no senescal. Override é local por
  projeto/máquina, não versionado por padrão e não se propaga a outros clones.
- **A rule não lê o campo:** se o parâmetro/prioridade desejados são ignorados
  hoje (ver tabela em `9.5.1`: `protected-branch.branches`,
  `priority` com `meta.priority`), override não resolve — é mudança de
  template/rule, não de config local.
- **Editar o provisionado:** nunca edite `.claude/hooks/config.json` esperando
  persistir; o próximo `setup run claude` (sobrescreve por default) apaga.
  Override em `.senescal/` sobrevive à re-provisão justamente por ficar fora
  de `.claude/`.

### 9.6 Como criar uma rule customizada `[MOLDE]`

Uma rule é um arquivo `.mjs` que exporta `meta`, `matches()` e `execute()`.
Contrato completo:

```javascript
// .claude/hooks/rules-custom/minha-rule.mjs
import { deny } from '../actions/deny.mjs';

/**
 * meta: metadados da rule
 * - name: nome único (usado no config.json para habilitar/desabilitar/mudar prioridade)
 * - events: lista de eventos que a rule escuta (PreToolUse, PostToolUse, SessionStart, SessionEnd)
 * - priority: prioridade (maior = roda primeiro). Convenção:
 *   - 200+: autoridade (bloqueios críticos)
 *   - 100-199: fluxo (redirecionamentos)
 *   - 70-99: estado (contexto de sessão)
 *   - 30-69: hints (sugestões)
 *   - 1-29: setup (inicialização)
 * - outputMode: 'first-match' (default) ou 'combine' (ver "Output modes" abaixo)
 */
export const meta = {
  name: 'minha-rule',
  events: ['PreToolUse'],
  priority: 100,
  outputMode: 'first-match',
};

/**
 * matches: decide se a rule deve rodar para este input.
 * @param {object} input — payload do Claude Code (tool_name, tool_input, etc.)
 * @param {object} ctx — { ...config, cwd, rule } (engine/runner.mjs:134,139-140):
 *   config inteira espalhada no topo; cwd = input.cwd || process.cwd();
 *   rule = config desta rule no config.json (ex.: ctx.rule.message)
 * @returns {boolean} — true se a rule deve rodar
 */
export function matches(input, ctx) {
  if (input.tool_name !== 'Bash') return false;
  const cmd = String(input.tool_input?.command || '');
  return cmd.includes('meu-comando');
}

/**
 * execute: produz o output JSON (deny, hint, additionalContext, etc.)
 * @param {object} input — payload do Claude Code
 * @param {object} ctx — { ...config, cwd, rule } (engine/runner.mjs:134,139-140):
 *   config inteira espalhada no topo; cwd = input.cwd || process.cwd();
 *   rule = config desta rule no config.json (ex.: ctx.rule.message)
 * @returns {object|null} — output JSON para stdout, ou null para permitir
 */
export function execute(input, ctx) {
  const cmd = String(input.tool_input?.command || '');

  // Lógica de decisão
  if (cmd.includes('--force')) {
    return deny('meu-hook: --force não é permitido neste projeto');
  }

  return null; // permite
}
```

**Exemplo completo**: rule que bloqueia `git push --force` em branches específicas:

```javascript
// .claude/hooks/rules-custom/no-force-push.mjs
import { parseCommand } from '../conditions/command-matches.mjs';
import { checkSessionFast, getBranch } from '../conditions/session-state.mjs';
import { deny } from '../actions/deny.mjs';

export const meta = {
  name: 'no-force-push',
  events: ['PreToolUse'],
  priority: 170, // alta — segurança
};

// Convenção do exemplo: '*' final é glob simples de prefixo (ex.: 'release/*').
const PROTECTED_BRANCHES = ['main', 'production', 'release/*'];

function isProtectedBranch(branch) {
  return PROTECTED_BRANCHES.some((pattern) =>
    pattern.endsWith('*') ? branch.startsWith(pattern.slice(0, -1)) : branch === pattern,
  );
}

// `git push` com --force/--force-with-lease (ou -f em cluster) em algum segmento,
// via parseCommand (molde: rules/repo-invariants.mjs).
function isForcePushCommand(cmd) {
  return parseCommand(cmd).some((seg) => {
    if (seg.cmd !== 'git' || seg.sub !== 'push') return false;
    const idx = seg.words.indexOf(seg.sub);
    const args = idx >= 0 ? seg.words.slice(idx + 1) : [];
    const sep = args.indexOf('--'); // depois de '--' tudo é refspec, nunca flag
    const flags = sep >= 0 ? args.slice(0, sep) : args;
    return flags.some(
      (w) => w === '--force' || w.startsWith('--force-with-lease') || (/^-[a-zA-Z]+$/.test(w) && w.includes('f')),
    );
  });
}

export function matches(input) {
  if (input?.tool_name !== 'Bash') return false;
  return isForcePushCommand(String(input.tool_input?.command || ''));
}

export function execute(input, { cwd } = {}) {
  const branch = getBranch(checkSessionFast(cwd));
  if (!branch) return null; // fail-open: sem branch determinável, permite
  if (!isProtectedBranch(branch)) return null;
  return deny(`no-force-push: --force não é permitido em ${branch}`);
}
```

**Fail-open**: o runner envolve `matches()` e `execute()` no mesmo try/catch
por rule (`engine/runner.mjs:138-150`) — erro em qualquer um dos dois pula a
rule e tenta a próxima. Se todas quebrarem, o hook permite (não bloqueia).
Isso é intencional: melhor permitir do que travar o projeto inteiro.

**Output modes**:

- `first-match` (default): primeira rule que produz output NON-NULL ganha e o
  runner retorna na hora. PreToolUse/PostToolUse usam esse modo (deny prioritário).
- `combine`: vale se **qualquer** rule carregada do evento declara
  `outputMode: 'combine'` (`engine/runner.mjs:131`) — uma única rule combine
  muda o comportamento do evento inteiro, não só o dela. Nesse modo só
  sobrevivem outputs com `hookSpecificOutput.additionalContext`
  (`engine/runner.mjs:155-158`): um `deny` retornado em modo combine é
  descartado silenciosamente (esse output não emite nada).
  Deny, portanto, exige `first-match`. SessionStart/SessionEnd usam combine
  (múltiplas rules podem produzir hints).

---

## 10. Como isso se replica `[MOLDE]`

Para adaptar o sistema de hooks a outro repositório:

1. **Crie a estrutura modular:** `entry-points/`, `engine/`, `rules/`,
   `conditions/`, `actions/`, `lib/`.
2. **Implemente o engine** (runner + config-loader) — é agnóstico ao domínio.
3. **Escreva as rules** específicas do seu repo em `rules/`, cada uma
   seguindo o contrato (`meta`, `matches`, `execute`).
4. **Declare no config** (`config.json`) — enable/disable/priority/params.
5. **Mantenha fail-open** como invariante — rules nunca bloqueiam por bug
   próprio.
6. **Use conditions/actions reutilizáveis** — não reimplemente tokenização
   ou decisões em cada rule.

**Fonte canônica do senescal:**

- Templates: `packages/cli/templates/claude/hooks/`
- Engine: `packages/cli/templates/claude/hooks/engine/`
- Config: `packages/cli/templates/claude/hooks/config.json`
- Entry-point: `packages/cli/templates/claude/hooks/entry-points/run.mjs`
- Snippet: `packages/cli/templates/claude/settings.snippet.json`
- Provisionamento: `packages/cli/src/setup/run/claude.mjs`

---

## Notas de replicação

Para adaptar este documento a outro repositório:

1. **Substitua as rules específicas** na seção 6 (tabela) pelas rules do seu repo.
2. **Mantenha a estrutura** das seções `[MOLDE]` — elas descrevem o padrão
   reutilizável (arquitetura modular, fail-open, como adicionar).
3. **A seção 5 (arquitetura modular)** é quase toda reaproveitável — o engine
   é agnóstico ao domínio; só as rules são específicas.
4. **A seção 7 (lib interna)** é específica se você reimplementar o
   tokenizador; caso contrário, copie os paths e contratos.
5. **A seção 8 (relação com plugins `when:`)** vale para qualquer repo que
   tenha ambos os mecanismos (hooks do harness + plugins do CLI).
